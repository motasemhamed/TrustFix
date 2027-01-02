'use strict';
/* TrustFix backend tests. Fresh embedded Postgres in /tmp; ONLY external
   boundaries are mocked (Pi token verify, Pi payment API, outbound payout,
   AI) via the NODE_ENV=test adapter hook. Everything else is real code+DB. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Postgres refuses to run as root. When invoked as root, copy the app to an
// isolated /tmp dir and re-run this file as user `nobody` (no host changes).
if (typeof process.getuid === 'function' && process.getuid() === 0 && !process.env.TF_TEST_REEXEC) {
  const { spawnSync, execFileSync } = require('child_process');
  const appDir = path.join(__dirname, '..');
  const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trustfix-test-app-'));
  fs.cpSync(appDir, copyDir, { recursive: true, dereference: false, verbatimSymlinks: true });
  // Mainnet local-layer tests execute the published root page; carry it along.
  const rootIndex = path.join(appDir, '..', 'index.html');
  if (fs.existsSync(rootIndex))
    fs.copyFileSync(rootIndex, path.join(copyDir, 'test', 'root-index.html'));
  execFileSync('chown', ['-R', '65534:65534', copyDir]);
  let pw = '';
  try { pw = fs.readFileSync(path.join(os.homedir(), '.pgtest-pw'), 'utf8').trim(); } catch { /* generated in child */ }
  const child = spawnSync('setpriv',
    ['--reuid=65534', '--regid=65534', '--clear-groups', process.execPath,
     path.join(copyDir, 'test', 'run-tests.js')],
    { stdio: 'inherit', env: { ...process.env, TF_TEST_REEXEC: '1', HOME: '/tmp', TF_PGTEST_PW: pw } });
  fs.rmSync(copyDir, { recursive: true, force: true });
  process.exit(child.status === null ? 1 : child.status);
}

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ok -', name); }
  else { failed++; console.log('  FAIL -', name, extra !== undefined ? JSON.stringify(extra) : ''); }
}
function eq(name, actual, expected) { check(name, actual === expected, { actual, expected }); }

async function main() {
  // ---- fresh local Postgres (embedded, isolated in /tmp) ----
  const EmbeddedPostgres = require('embedded-postgres').default;
  let password = process.env.TF_PGTEST_PW || '';
  if (!password) try { password = fs.readFileSync(path.join(os.homedir(), '.pgtest-pw'), 'utf8').trim(); } catch { /* generated below */ }
  if (!password) password = crypto.randomBytes(16).toString('hex');
  const port = 55432 + Math.floor(Math.random() * 1000);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trustfix-pg-'));
  const pg = new EmbeddedPostgres({ databaseDir: dataDir, user: 'postgres', password,
    port, persistent: false, autoRehydrateSymlinks: true, onLog: () => {}, onError: () => {} });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('trustfix_test');

  process.env.NODE_ENV = 'test';
  process.env.APP_NETWORK = 'testnet';
  process.env.SESSION_SECRET = 'test-session-secret-at-least-32-chars-long';
  process.env.ADMIN_PI_UIDS = 'uid-admin';
  process.env.DATABASE_URL = `postgres://postgres:${encodeURIComponent(password)}@127.0.0.1:${port}/trustfix_test`;
  delete process.env.PI_API_KEY; delete process.env.APP_WALLET_SEED;
  delete process.env.PI_APP_ID; delete process.env.AI_API_KEY; delete process.env.CRON_SECRET;

  const { migrate } = require('../scripts/migrate');
  await migrate(process.env.DATABASE_URL);
  const { query, getPool } = require('../lib/db');
  const money = require('../lib/money');

  // ---- mocked external boundaries only ----
  const identities = {
    'tok-admin': { uid: 'uid-admin', username: 'owner' },
    'tok-customer': { uid: 'uid-customer', username: 'customer1' },
    'tok-customer2': { uid: 'uid-customer2', username: 'customer2' },
    'tok-tech': { uid: 'uid-tech', username: 'tech1', wallet_address: 'GTECHWALLET', scopes: ['username','payments','wallet_address'] },
    'tok-logout': { uid: 'uid-logout', username: 'logoutuser' },
    // Real Pi UserDTO: credentials.scopes proves the grant, no wallet_address.
    'tok-wallet-scope': { uid: 'uid-wallet-scope', username: 'walletscope', wallet_address: null,
      scopes: ['username','payments','wallet_address'] },
    'tok-wallet-noscope': { uid: 'uid-wallet-noscope', username: 'walletnoscope', wallet_address: null,
      scopes: ['username','payments'] },
  };
  const piPayments = new Map();
  const payoutLegs = [];
  let payoutSeq = 0;
  global.__TRUSTFIX_TEST_ADAPTERS__ = {
    verifyAccessToken: async token => {
      if (!identities[token]) { const e = new Error('invalid'); e.status = 401; e.code = 'invalid_pi_token'; throw e; }
      return identities[token];
    },
    getPayment: async id => piPayments.get(id) || null,
    approvePayment: async id => ({ identifier: id, status: { developer_approved: true } }),
    completePayment: async (id, txid) => ({ identifier: id, transaction: { txid, verified: true }, status: { developer_completed: true } }),
    cancelPayment: async id => ({ identifier: id, status: { cancelled: true } }),
    sendPayout: async ({ recipientPiUid, amountPi, metadata }) => {
      payoutSeq++;
      payoutLegs.push({ recipientPiUid, amountPi, kind: metadata.kind, booking_id: metadata.booking_id });
      return { pi_payment_id: 'payout-' + payoutSeq, txid: 'payout-tx-' + payoutSeq };
    },
    aiRecommend: async () => ({ recommendation: 'partial_refund', refund_amount_pi: '4', confidence: 0.8, reasoning: 'mock boundary' }),
    sendSupportMail: async (msg, uid) => { global.__supportSent = { msg, uid }; return { sent: true, to: 'motasemhamed@gmail.com' }; },
  };

  const auth = require('../api/auth');
  const technicians = require('../api/technicians');
  const bookings = require('../api/bookings');
  const payments = require('../api/payments');
  const release = require('../api/payments/release');
  const ratings = require('../api/ratings');
  const disputes = require('../api/disputes');
  const admin = require('../api/admin');
  const cron = require('../api/cron/auto-release');

  async function call(handlerFn, method, url, { body, token } = {}) {
    const req = { method, url, headers: {}, body: body || {} };
    if (token) req.headers.authorization = 'Bearer ' + token;
    let status = 0, payload = '';
    const res = { writeHead: s => { status = s; }, setHeader: () => {},
      end: b => { payload = b || ''; } };
    await handlerFn(req, res);
    let json = null; try { json = JSON.parse(payload); } catch { /* */ }
    return { status, json };
  }
  let dayOff = 2; const future = () => new Date(Date.now() + (dayOff += 3) * 24 * 3600 * 1000).toISOString();
  async function signIn(tok) {
    const r = await call(auth, 'POST', '/api/auth?action=verify', { body: { access_token: tok } });
    return r;
  }
  async function makePaidBooking(customerTok, customerUid, piId) {
    const created = await call(bookings, 'POST', '/api/bookings?action=create',
      { token: customerTok, body: { technician_id: techId, scheduled_at: future(), hours: 2, description: 'AC not cooling', address: 'Cairo', phone: '01000000001', customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City', building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice' } });
    const id = created.json.booking.id;
    await call(bookings, 'POST', '/api/bookings?action=accept', { token: techTok, body: { booking_id: id } });
    await call(payments, 'POST', '/api/payments?action=create', { token: customerTok, body: { booking_id: id, idempotency_key: 'idem-' + piId } });
    piPayments.set(piId, { user_uid: customerUid, amount: 10, metadata: { booking_id: id },
      direction: 'user_to_app', network: 'Pi Testnet', transaction: { txid: 'tx-' + piId, verified: true } });
    await call(payments, 'POST', '/api/payments?action=approve', { token: customerTok, body: { booking_id: id, pi_payment_id: piId } });
    const done = await call(payments, 'POST', '/api/payments?action=complete',
      { token: customerTok, body: { booking_id: id, pi_payment_id: piId, txid: 'tx-' + piId } });
    return { id, done };
  }

  console.log('== money unit checks ==');
  eq('parsePi 10', money.parsePi('10'), 100000000n);
  eq('parsePi 5.4', money.parsePi('5.4'), 54000000n);
  eq('formatPi 9', money.formatPi(90000000n), '9');
  const split = money.splitCommission(money.parsePi('10'), 1000);
  eq('10 Pi split technician 9', money.formatPi(split.technician), '9');
  eq('10 Pi split platform 1', money.formatPi(split.platform), '1');
  const splitPartial = money.splitCommission(money.parsePi('6'), 1000);
  eq('partial remainder 6 -> tech 5.4', money.formatPi(splitPartial.technician), '5.4');
  eq('partial remainder 6 -> platform 0.6', money.formatPi(splitPartial.platform), '0.6');

  console.log('== health / bootstrap / catalog ==');
  let r = await call(auth, 'GET', '/api/auth?action=health');
  eq('health 200', r.status, 200);
  eq('health db ok', r.json.db, 'ok');
  eq('health 14 tables', r.json.tables.length, 14);
  eq('health payments not configured', r.json.payments.configured, false);
  r = await call(auth, 'GET', '/api/auth?action=bootstrap');
  eq('bootstrap commission 10%', r.json.settings.commission_percent, 10);
  eq('bootstrap guarantee 14', r.json.settings.guarantee_days, 14);
  eq('bootstrap trades 150 approved occupations', r.json.trades.length, 150);
  check('occupations bilingual + categorized', r.json.trades.every(t => t.name_en && t.name_ar && t.category_en && t.category_ar));
  check('approved list first/last exact', r.json.trades[0].slug === 'plumber' && r.json.trades[0].name_ar === 'سباك' && r.json.trades[149].slug === 'furniture-and-antique-restorer' && r.json.trades[149].name_ar === 'مرمم أثاث وتحف');
  check('13 sections', new Set(r.json.trades.map(t => t.category_ar)).size === 13);
  eq('bootstrap countries 197', r.json.countries.length, 197);
  r = await call(technicians, 'GET', '/api/technicians?action=locations&country=Egypt');
  eq('Egypt 27 governorates', r.json.cities.length, 27);
  r = await call(technicians, 'GET', '/api/technicians?action=list&country=Egypt');
  eq('no demo technicians (honest empty)', r.json.technicians.length, 0);

  console.log('== sign-in / RBAC ==');
  const adminIn = await signIn('tok-admin');
  eq('admin sign-in owner', adminIn.json.user.is_owner_admin, true);
  const adminTok = adminIn.json.session_token;
  const custIn = await signIn('tok-customer');
  const custTok = custIn.json.session_token;
  const cust2Tok = (await signIn('tok-customer2')).json.session_token;
  const techIn = await signIn('tok-tech');
  const techTok = techIn.json.session_token;
  r = await call(auth, 'GET', '/api/auth?action=me', { token: custTok });
  eq('me returns customer', r.json.user.username, 'customer1');
  r = await call(admin, 'GET', '/api/admin?action=dashboard');
  eq('no auth -> 401', r.status, 401);
  r = await call(admin, 'GET', '/api/admin?action=dashboard', { token: custTok });
  eq('customer admin -> 403', r.status, 403);
  const logoutTok = (await signIn('tok-logout')).json.session_token;
  r = await call(auth, 'POST', '/api/auth?action=logout', { token: logoutTok });
  eq('logout ok', r.status, 200);
  r = await call(auth, 'GET', '/api/auth?action=me', { token: logoutTok });
  eq('session invalid after logout', r.status, 401);
  // wallet_address comes from Pi.authenticate; /v2/me only proves the scope.
  const clientWallet = 'G' + 'A'.repeat(55);
  r = await call(auth, 'POST', '/api/auth?action=verify', { body: {
    access_token: 'tok-wallet-scope', pi_uid: 'uid-wallet-scope', wallet_address: clientWallet } });
  eq('scope granted + authenticate wallet saved (no false warning)', r.json.user.wallet_address, clientWallet);
  const walletScopeTok = r.json.session_token;
  r = await call(auth, 'GET', '/api/auth?action=me', { token: walletScopeTok });
  eq('saved wallet returned by loadMe', r.json.user.wallet_address, clientWallet);
  r = await call(auth, 'POST', '/api/auth?action=verify', { body: {
    access_token: 'tok-wallet-noscope', pi_uid: 'uid-wallet-noscope', wallet_address: clientWallet } });
  eq('scope not granted -> client wallet ignored, warning remains', r.json.user.wallet_address, null);
  r = await call(auth, 'POST', '/api/auth?action=verify', { body: {
    access_token: 'tok-wallet-scope', pi_uid: 'someone-else', wallet_address: 'G' + 'B'.repeat(55) } });
  eq('uid mismatch -> client wallet not overwritten', r.json.user.wallet_address, clientWallet);

  console.log('== technician register -> verify -> visible ==');
  r = await call(technicians, 'POST', '/api/technicians?action=register', { token: techTok,
    body: { trade: 'ac', country: 'Egypt', city: 'Cairo', rate_pi_per_hour: '5', years_experience: 6,
      bio: 'AC specialist', consent: true, full_name: 'Tech One', contact_phone: '01000000009',
      documents: { id_photo_ref: 'ref-id', selfie_ref: 'ref-selfie', trade_proof_ref: 'ref-proof' } } });
  eq('register 201 pending', r.json.technician.verification_status, 'pending');
  const techId = r.json.technician.id;
  r = await call(technicians, 'GET', '/api/technicians?action=list&country=Egypt&city=Cairo&trade=ac');
  eq('pending technician invisible', r.json.technicians.length, 0);
  r = await call(admin, 'POST', '/api/admin?action=verify-technician', { token: adminTok,
    body: { technician_id: techId, decision: 'verified' } });
  eq('admin verify ok', r.status, 200);
  r = await call(technicians, 'GET', '/api/technicians?action=list&country=Egypt&city=Cairo&trade=ac');
  eq('verified technician visible', r.json.technicians.length, 1);
  eq('new technician rating null (not invented)', r.json.technicians[0].average_rating, null);
  eq('new technician completed 0', r.json.technicians[0].completed_jobs, 0);

  console.log('== booking + payments-not-activated ==');
  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: techTok,
    body: { technician_id: techId, scheduled_at: future(), hours: 2, description: 'x', address: 'y', phone: '01000000009', customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City', building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice' } });
  eq('self-booking denied', r.json.error, 'self_booking_not_allowed');
  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: custTok,
    body: { technician_id: techId, scheduled_at: future(), hours: 2, description: 'AC', address: 'Cairo', phone: '01000000001', customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City', building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice' } });
  eq('booking created', r.status, 201);
  eq('server total 10 Pi (5 x 2h)', r.json.booking.total_pi, '10');
  const booking1 = r.json.booking.id;
  await call(bookings, 'POST', '/api/bookings?action=accept', { token: techTok, body: { booking_id: booking1 } });
  r = await call(payments, 'POST', '/api/payments?action=create', { token: custTok, body: { booking_id: booking1 } });
  eq('payments not activated 503', r.status, 503);
  eq('payments_not_activated code', r.json.error, 'payments_not_activated');
  r = await call(bookings, 'GET', '/api/bookings?action=get&id=' + booking1, { token: custTok });
  eq('no state change while not activated', r.json.booking.status, 'accepted');

  // Activate payments (test config; payout/Pi boundaries mocked above).
  process.env.PI_API_KEY = 'test-key'; process.env.APP_WALLET_SEED = 'test-seed';
  process.env.PI_APP_ID = 'test-app';

  console.log('== escrow payment -> work-done -> confirm -> payout math ==');
  r = await call(payments, 'POST', '/api/payments?action=create', { token: custTok,
    body: { booking_id: booking1, idempotency_key: 'idem-b1' } });
  eq('payment create amount 10', r.json.amount, '10');
  piPayments.set('pi-b1', { user_uid: 'uid-customer', amount: 10, metadata: { booking_id: booking1 },
    direction: 'user_to_app', network: 'Pi Testnet', transaction: { txid: 'tx-b1', verified: true } });
  await call(payments, 'POST', '/api/payments?action=approve', { token: custTok, body: { booking_id: booking1, pi_payment_id: 'pi-b1' } });
  r = await call(payments, 'POST', '/api/payments?action=complete', { token: custTok,
    body: { booking_id: booking1, pi_payment_id: 'pi-b1', txid: 'tx-b1' } });
  eq('booking paid_held', r.json.booking.status, 'paid_held');
  r = await call(bookings, 'POST', '/api/bookings?action=work-done', { token: techTok, body: { booking_id: booking1 } });
  eq('work_done', r.json.booking.status, 'work_done');
  r = await call(bookings, 'POST', '/api/bookings?action=confirm', { token: custTok, body: { booking_id: booking1 } });
  eq('released after confirm', r.json.booking.status, 'released');
  eq('platform fee 1 Pi', r.json.booking.platform_fee_pi, '1');
  const leg1 = payoutLegs.find(l => l.booking_id === booking1);
  eq('technician payout 9 Pi', leg1 && leg1.amountPi, '9');
  eq('technician payout recipient', leg1 && leg1.recipientPiUid, 'uid-tech');

  console.log('== ratings both directions ==');
  r = await call(ratings, 'POST', '/api/ratings?action=submit', { token: custTok, body: { booking_id: booking1, stars: 5, comment: 'great' } });
  eq('customer rates technician', r.status, 201);
  r = await call(ratings, 'POST', '/api/ratings?action=submit', { token: techTok, body: { booking_id: booking1, stars: 4 } });
  eq('technician rates customer', r.status, 201);
  r = await call(ratings, 'POST', '/api/ratings?action=submit', { token: custTok, body: { booking_id: booking1, stars: 1 } });
  eq('duplicate rating denied', r.json.error, 'already_rated');
  r = await call(technicians, 'GET', '/api/technicians?action=list&country=Egypt');
  eq('computed average rating 5', r.json.technicians[0].average_rating, 5);
  eq('completed jobs 1', r.json.technicians[0].completed_jobs, 1);

  console.log('== accept timeout sweep ==');
  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: cust2Tok,
    body: { technician_id: techId, scheduled_at: future(), hours: 2, description: 'AC', address: 'Cairo', phone: '01000000002', customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City', building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice' } });
  const bookingTimeout = r.json.booking.id;
  await query("UPDATE bookings SET created_at = now() - interval '25 hours' WHERE id=$1", [bookingTimeout]);
  r = await call(cron, 'GET', '/api/cron/auto-release');
  check('sweep accept_timeouts >= 1', r.json.accept_timeouts >= 1, r.json);
  r = await call(bookings, 'GET', '/api/bookings?action=get&id=' + bookingTimeout, { token: cust2Tok });
  eq('booking expired after 24h no accept', r.json.booking.status, 'expired');

  console.log('== 72h auto-release sweep ==');
  const b3 = await makePaidBooking(custTok, 'uid-customer', 'pi-b3');
  eq('b3 paid_held', b3.done.json.booking.status, 'paid_held');
  r = await call(bookings, 'POST', '/api/bookings?action=start-work', { token: techTok, body: { booking_id: b3.id } });
  eq('b3 in_progress', r.json.booking.status, 'in_progress');
  await call(bookings, 'POST', '/api/bookings?action=work-done', { token: techTok, body: { booking_id: b3.id } });
  await query("UPDATE bookings SET work_done_at = now() - interval '73 hours' WHERE id=$1", [b3.id]);
  r = await call(cron, 'GET', '/api/cron/auto-release');
  check('sweep auto_released >= 1', r.json.auto_released >= 1, r.json);
  r = await call(bookings, 'GET', '/api/bookings?action=get&id=' + b3.id, { token: custTok });
  eq('b3 released by sweep', r.json.booking.status, 'released');

  console.log('== dispute -> AI gated -> partial decision math ==');
  const b4 = await makePaidBooking(custTok, 'uid-customer', 'pi-b4');
  await call(bookings, 'POST', '/api/bookings?action=work-done', { token: techTok, body: { booking_id: b4.id } });
  r = await call(disputes, 'POST', '/api/disputes?action=open', { token: custTok,
    body: { booking_id: b4.id, reason: 'Still not cooling', evidence: [{ kind: 'photo', ref: 'ref-photo-1' }] } });
  eq('dispute opened frozen', r.json.dispute.funds_frozen, true);
  eq('booking disputed', r.json.booking.status, 'disputed');
  const dispute4 = r.json.dispute.id;
  const savedAi = global.__TRUSTFIX_TEST_ADAPTERS__.aiRecommend;
  delete global.__TRUSTFIX_TEST_ADAPTERS__.aiRecommend;
  r = await call(disputes, 'POST', '/api/disputes?action=ai-recommend', { token: adminTok, body: { dispute_id: dispute4 } });
  eq('ai not configured escalates, no fake decision', r.json.ai_status, 'not_configured');
  eq('escalated to admin', r.json.escalated_to_admin, true);
  eq('no ai recommendation invented', r.json.ai_recommendation, null);
  r = await call(disputes, 'POST', '/api/disputes?action=evidence', { token: techTok,
    body: { dispute_id: dispute4, note: 'AC fixed, photo attached', data_url: 'data:image/jpeg;base64,/9j/4AAQ' } });
  eq('technician evidence upload ok', r.status, 200);
  eq('evidence from both sides', r.json.dispute.evidence.length, 2);
  r = await call(disputes, 'POST', '/api/disputes?action=request-evidence', { token: adminTok, body: { dispute_id: dispute4, hours: 48 } });
  eq('admin requests evidence', r.json.dispute.stage, 'awaiting_evidence');
  check('evidence deadline set', !!r.json.dispute.evidence_deadline_at, r.json.dispute);
  global.__TRUSTFIX_TEST_ADAPTERS__.aiRecommend = savedAi;
  const legsBefore = payoutLegs.length;
  r = await call(disputes, 'POST', '/api/disputes?action=ai-recommend', { token: adminTok, body: { dispute_id: dispute4 } });
  eq('ai recommendation returned', r.json.ai_recommendation.recommendation, 'partial_refund');
  eq('ai moved no money', payoutLegs.length, legsBefore);
  r = await call(admin, 'POST', '/api/admin?action=decide-dispute', { token: adminTok,
    body: { dispute_id: dispute4, decision: 'partial_refund', refund_amount_pi: '4', reason: 'Partial fault' } });
  eq('partially_refunded', r.json.booking.status, 'partially_refunded');
  eq('partial platform fee 0.6', r.json.booking.platform_fee_pi, '0.6');
  eq('partial refund 4', r.json.booking.refund_pi, '4');
  const b4legs = payoutLegs.filter(l => l.booking_id === b4.id);
  eq('partial customer leg 4', (b4legs.find(l => l.kind === 'customer_partial_refund') || {}).amountPi, '4');
  eq('partial technician leg 5.4', (b4legs.find(l => l.kind === 'technician_release') || {}).amountPi, '5.4');
  r = await call(ratings, 'POST', '/api/ratings?action=submit', { token: custTok, body: { booking_id: b4.id, stars: 3 } });
  eq('rating allowed after partial refund', r.status, 201);

  console.log('== dispute -> full refund decision; rating denied ==');
  const b5 = await makePaidBooking(cust2Tok, 'uid-customer2', 'pi-b5');
  r = await call(disputes, 'POST', '/api/disputes?action=open', { token: cust2Tok,
    body: { booking_id: b5.id, reason: 'Technician never came' } });
  const dispute5 = r.json.dispute.id;
  r = await call(admin, 'POST', '/api/admin?action=decide-dispute', { token: adminTok,
    body: { dispute_id: dispute5, decision: 'full_refund', reason: 'No-show proven' } });
  eq('refunded', r.json.booking.status, 'refunded');
  const b5leg = payoutLegs.find(l => l.booking_id === b5.id);
  eq('full refund leg 10 to customer', b5leg && b5leg.amountPi, '10');
  eq('full refund recipient customer', b5leg && b5leg.recipientPiUid, 'uid-customer2');
  r = await call(ratings, 'POST', '/api/ratings?action=submit', { token: cust2Tok, body: { booking_id: b5.id, stars: 1 } });
  eq('rating denied on full refund', r.json.error, 'rating_not_allowed');

  console.log('== dispute freeze blocks a pending payout ==');
  const b6 = await makePaidBooking(custTok, 'uid-customer', 'pi-b6');
  await call(bookings, 'POST', '/api/bookings?action=work-done', { token: techTok, body: { booking_id: b6.id } });
  delete process.env.PI_API_KEY; // payout config disappears -> obligation blocked, not released
  r = await call(bookings, 'POST', '/api/bookings?action=confirm', { token: custTok, body: { booking_id: b6.id } });
  eq('confirm with payout config missing stays release_pending', r.json.booking.status, 'release_pending');
  r = await call(disputes, 'POST', '/api/disputes?action=open', { token: custTok,
    body: { booking_id: b6.id, reason: 'Wait, fault returned' } });
  const dispute6 = r.json.dispute.id;
  process.env.PI_API_KEY = 'test-key';
  const legsBefore6 = payoutLegs.filter(l => l.booking_id === b6.id).length;
  r = await call(release, 'POST', '/api/payments/release?action=process-payouts', { token: adminTok });
  eq('frozen payout not processed', payoutLegs.filter(l => l.booking_id === b6.id).length, legsBefore6);
  r = await call(admin, 'POST', '/api/admin?action=decide-dispute', { token: adminTok,
    body: { dispute_id: dispute6, decision: 'release', reason: 'Work verified' } });
  eq('release decision settles booking', r.json.booking.status, 'released');
  const b6legs = payoutLegs.filter(l => l.booking_id === b6.id);
  eq('exactly one technician leg paid', b6legs.length, 1);
  eq('released leg 9 Pi', b6legs[0] && b6legs[0].amountPi, '9');

  console.log('== settings update reflected ==');
  r = await call(admin, 'POST', '/api/admin?action=update-settings', { token: adminTok,
    body: { settings: { guarantee_days: 15 } } });
  eq('guarantee locked update rejected', r.status, 400);
  r = await call(auth, 'GET', '/api/auth?action=bootstrap');
  eq('bootstrap guarantee stays locked 14', r.json.settings.guarantee_days, 14);
  await call(admin, 'POST', '/api/admin?action=update-settings', { token: adminTok,
    body: { settings: { guarantee_days: 14 } } });
  r = await call(admin, 'GET', '/api/admin?action=dashboard', { token: adminTok });
  check('dashboard bookings counted from real rows', r.json.dashboard.bookings >= 6, r.json.dashboard);
  eq('dashboard 14d series', r.json.dashboard.series_14d.length, 14);
  check('dashboard by-status chart data', r.json.dashboard.bookings_by_status.length >= 1, r.json.dashboard);
  check('dashboard activity feed', Array.isArray(r.json.dashboard.recent_activity), r.json.dashboard);
  r = await call(admin, 'GET', '/api/admin?action=reports', { token: adminTok });
  check('reports has technician earnings', r.json.reports.technicians.length >= 1, r.json.reports);

  console.log('== fix-list guards ==');
  r = await call(technicians, 'GET', '/api/technicians?action=list&country=Egypt');
  eq('public tech list shows professional mobile (owner CUSTOMER order)', r.json.technicians[0].contact_phone, '01000000009');
  r = await call(bookings, 'GET', '/api/bookings?action=mine', { token: custTok });
  check('mine has my_role + net estimate', r.json.bookings.every(b => b.my_role === 'customer' && b.technician_net_pi), r.json.bookings[0]);
  r = await call(bookings, 'GET', '/api/bookings?action=get&id=not-a-uuid', { token: custTok });
  eq('invalid uuid -> 400', r.status, 400);
  r = await call(admin, 'POST', '/api/admin?action=update-settings', { token: adminTok,
    body: { settings: { commission_bps: 6000 } } });
  eq('commission locked update rejected', r.status, 400);
  r = await call(admin, 'POST', '/api/admin?action=update-settings', { token: adminTok,
    body: { settings: { guarantee_days: 1.5 } } });
  eq('fractional setting rejected', r.status, 400);
  // guarantee dispute after release -> platform-funded refund leg, booking stays released
  r = await call(disputes, 'POST', '/api/disputes?action=open', { token: custTok,
    body: { booking_id: booking1, reason: 'Fault returned within guarantee' } });
  eq('guarantee dispute opens on released', r.status, 201);
  const gDispute = r.json.dispute.id;
  r = await call(admin, 'POST', '/api/admin?action=decide-dispute', { token: adminTok,
    body: { dispute_id: gDispute, decision: 'partial_refund', refund_amount_pi: '2', reason: 'Guarantee' } });
  eq('guarantee booking stays released', r.json.booking.status, 'released');
  const gLeg = payoutLegs.filter(l => l.booking_id === booking1 && l.amountPi === '2');
  eq('guarantee refund leg paid once', gLeg.length, 1);
  eq('guarantee refund to customer', gLeg[0] && gLeg[0].recipientPiUid, 'uid-customer');

  // rebook: new booking linked to the original (same customer + technician only).
  // Price policy (owner decision 2026-12-27): a rebooking is priced at the
  // technician's CURRENT rate, never forced to the previous booking's price.
  // booking1 was 5 Pi/h x 2h = 10; raise the rate to 6 before rebooking.
  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { trade: 'ac', country: 'Egypt', city: 'Cairo', rate_pi_per_hour: '6', years_experience: 6,
      bio: 'AC specialist', full_name: 'Tech One', contact_phone: '01000000009' } });
  eq('technician rate raised to 6 before rebook', r.status, 200);
  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: custTok,
    body: { technician_id: techId, scheduled_at: future(), hours: 2, description: 'AC again',
      address: 'Cairo', phone: '01000000001', customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City', building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice', previous_booking_id: booking1 } });
  eq('rebook created', r.status, 201);
  eq('rebook linked to original', r.json.booking.previous_booking_id, booking1);
  eq('rebook guarantee_until null before work done', r.json.booking.guarantee_until, null);
  eq('rebook uses current rate 6 (not previous 5)', r.json.booking.rate_pi_per_hour, '6');
  eq('rebook total 12 = current 6 x 2h (not previous 10)', r.json.booking.total_pi, '12');
  const rebookId = r.json.booking.id;
  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: cust2Tok,
    body: { technician_id: techId, scheduled_at: future(), hours: 1, description: 'x',
      address: 'y', phone: '01000000002', customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City', building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice', previous_booking_id: booking1 } });
  eq('rebook link to another customer booking rejected', r.status, 404);
  await call(bookings, 'POST', '/api/bookings?action=cancel', { token: custTok, body: { booking_id: rebookId } });
  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { trade: 'ac', country: 'Egypt', city: 'Cairo', rate_pi_per_hour: '5', years_experience: 6,
      bio: 'AC specialist', full_name: 'Tech One', contact_phone: '01000000009' } });
  eq('technician rate restored to 5 after rebook test', r.status, 200);


  console.log('== customer section: details, saved addresses, profile, cycle guards ==');
  const custBody = { customer_name: 'Customer One', phone: '01000000001',
    customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City',
    address: '12 Tahrir St', building_no: '12', floor_apartment: '3 / 7',
    extra_instructions: 'Ring twice' };
  r = await call(auth, 'POST', '/api/auth?action=save-address',
    { token: custTok, body: { ...custBody, label: 'Home' } });
  eq('saved address created on server', r.status, 201);
  const addr1 = r.json.address.id;
  r = await call(auth, 'POST', '/api/auth?action=save-address',
    { token: custTok, body: { ...custBody, label: 'Work', district: 'Maadi' } });
  eq('second saved address created', r.status, 201);
  r = await call(auth, 'GET', '/api/auth?action=addresses', { token: custTok });
  eq('saved addresses listed (2)', r.json.addresses.length, 2);
  check('saved address carries every customer field',
    r.json.addresses.every(a => a.customer_name && a.phone && a.customer_country &&
      a.customer_city && a.district && a.address && a.building_no &&
      a.floor_apartment && a.extra_instructions));
  r = await call(auth, 'POST', '/api/auth?action=save-address',
    { token: custTok, body: { ...custBody, customer_name: '' } });
  eq('saved address without full name rejected', r.json.error, 'invalid_customer_details');
  r = await call(auth, 'GET', '/api/auth?action=addresses');
  eq('saved addresses require sign-in', r.status, 401);
  r = await call(auth, 'POST', '/api/auth?action=delete-address',
    { token: cust2Tok, body: { id: addr1 } });
  eq('cannot delete another customer address', r.status, 404);
  r = await call(auth, 'POST', '/api/auth?action=delete-address',
    { token: custTok, body: { id: addr1 } });
  eq('saved address deleted', r.status, 200);
  r = await call(auth, 'GET', '/api/auth?action=addresses', { token: custTok });
  eq('saved addresses listed after delete (1)', r.json.addresses.length, 1);

  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: custTok,
    body: { technician_id: techId, scheduled_at: future(), hours: 1,
      description: 'AC', address: 'Cairo', phone: '01000000001' } });
  eq('booking without customer details rejected', r.json.error, 'invalid_customer_details');
  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: custTok,
    body: { technician_id: techId, scheduled_at: future(), hours: 1,
      description: 'AC check', ...custBody } });
  eq('booking with customer details created', r.status, 201);
  check('booking carries customer name/country/city/district/building/floor/instructions',
    r.json.booking.customer_name === 'Customer One' &&
    r.json.booking.customer_country === 'Egypt' &&
    r.json.booking.customer_city === 'Cairo' &&
    r.json.booking.district === 'Nasr City' &&
    r.json.booking.building_no === '12' &&
    r.json.booking.floor_apartment === '3 / 7' &&
    r.json.booking.extra_instructions === 'Ring twice' &&
    r.json.booking.address === '12 Tahrir St');
  const custBookingId = r.json.booking.id;
  r = await call(bookings, 'GET', '/api/bookings?action=mine', { token: techTok });
  const techView = r.json.bookings.find(b => b.id === custBookingId);
  check('technician sees customer name + district before accept, detailed address hidden',
    techView && techView.customer_name === 'Customer One' &&
    techView.district === 'Nasr City' && techView.address === null);
  r = await call(bookings, 'POST', '/api/bookings?action=accept',
    { token: custTok, body: { booking_id: custBookingId } });
  eq('customer cannot accept own booking', r.status, 403);
  r = await call(bookings, 'POST', '/api/bookings?action=confirm',
    { token: custTok, body: { booking_id: custBookingId } });
  eq('confirm before work done rejected', r.status, 409);
  r = await call(bookings, 'POST', '/api/bookings?action=work-done',
    { token: techTok, body: { booking_id: custBookingId } });
  eq('work-done before escrow payment rejected', r.status, 409);
  r = await call(bookings, 'POST', '/api/bookings?action=start-work',
    { token: techTok, body: { booking_id: custBookingId } });
  eq('start-work before escrow payment rejected', r.status, 409);
  r = await call(bookings, 'POST', '/api/bookings?action=accept',
    { token: techTok, body: { booking_id: custBookingId } });
  eq('technician accepts booking', r.json.booking.status, 'accepted');
  r = await call(bookings, 'GET', '/api/bookings?action=mine', { token: techTok });
  const techView2 = r.json.bookings.find(b => b.id === custBookingId);
  check('technician sees detailed address + building/floor/instructions after accept',
    techView2 && techView2.address === '12 Tahrir St' &&
    techView2.building_no === '12' && techView2.floor_apartment === '3 / 7' &&
    techView2.extra_instructions === 'Ring twice');
  r = await call(bookings, 'GET', '/api/bookings?action=notifications', { token: custTok });
  check('customer notified of acceptance',
    r.json.notifications.some(n => n.booking_id === custBookingId && n.event_type === 'accepted'));
  r = await call(bookings, 'POST', '/api/bookings?action=cancel',
    { token: custTok, body: { booking_id: custBookingId } });
  eq('accepted unpaid booking cancellable, no deduction', r.json.booking.status, 'cancelled');

  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { trade: 'ac', country: 'Egypt', city: 'Cairo', rate_pi_per_hour: '5',
      bio: 'AC specialist', full_name: 'Tech One', contact_phone: '01000000009',
      contact_email: 'not-an-email' } });
  eq('invalid technician email rejected', r.json.error, 'invalid_email');
  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { trade: 'ac', country: 'Egypt', city: 'Cairo', rate_pi_per_hour: '5',
      bio: 'AC specialist', full_name: 'Tech One', contact_phone: '01000000009',
      contact_email: 'tech1@example.com' } });
  eq('technician email saved', r.json.technician.contact_email, 'tech1@example.com');
  r = await call(technicians, 'GET', '/api/technicians?action=get&id=' + techId);
  check('public profile shows mobile + email + verification + places',
    r.json.technician.contact_phone === '01000000009' &&
    r.json.technician.contact_email === 'tech1@example.com' &&
    r.json.technician.verification_status === 'verified' &&
    r.json.technician.country === 'Egypt' && r.json.technician.city === 'Cairo' &&
    r.json.technician.pi_uid === 'uid-tech');

  console.log('== availability calendar ==');
  const availLib = require('../lib/availability');
  const tomorrow = new Date(Date.now() + 86400e3).toISOString().slice(0, 10);
  const dayAfter = new Date(Date.now() + 2 * 86400e3).toISOString().slice(0, 10);
  const cal = { tz_offset_minutes: 0, days: { [tomorrow]: { slots: [19, 9, 9] }, [dayAfter]: { off: true } } };
  const cleaned = availLib.validateAvailability(cal);
  eq('calendar slots deduped+sorted', JSON.stringify(cleaned.days[tomorrow].slots), '[9,19]');
  eq('earliest slot computed', availLib.earliestSlot(cleaned), tomorrow + 'T09:00:00.000Z');
  eq('slot allowed exact', availLib.isSlotAllowed(cleaned, tomorrow + 'T19:00:00.000Z'), true);
  eq('non-slot rejected', availLib.isSlotAllowed(cleaned, tomorrow + 'T10:00:00.000Z'), false);
  eq('off day rejected', availLib.isSlotAllowed(cleaned, dayAfter + 'T09:00:00.000Z'), false);
  eq('past rejected', availLib.isSlotAllowed(cleaned, new Date(Date.now() - 3600e3).toISOString()), false);
  eq('legacy no-calendar allowed', availLib.isSlotAllowed(null, tomorrow + 'T10:00:00.000Z'), true);
  let badCal = false;
  try { availLib.validateAvailability({ tz_offset_minutes: 0, days: { [tomorrow]: { slots: [7] } } }); }
  catch { badCal = true; }
  check('invalid slot hour rejected', badCal);
  badCal = false;
  try { availLib.validateAvailability({ tz_offset_minutes: 9999, days: {} }); } catch { badCal = true; }
  check('invalid tz offset rejected', badCal);

  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { trade: 'ac', country: 'Egypt', city: 'Cairo', rate_pi_per_hour: '5', years_experience: 6,
      bio: 'AC specialist', full_name: 'Tech One', contact_phone: '01000000009', availability: cal } });
  eq('calendar saved on profile', r.status, 200);
  eq('profile earliest from calendar', r.json.technician.next_available_at, tomorrow + 'T09:00:00.000Z');
  r = await call(technicians, 'GET', '/api/technicians?action=availability&id=' + techId);
  eq('availability endpoint ok', r.status, 200);
  eq('availability not legacy', r.json.legacy, false);
  eq('availability earliest', r.json.earliest, tomorrow + 'T09:00:00.000Z');
  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { trade: 'ac', country: 'Egypt', city: 'Cairo', rate_pi_per_hour: '5',
      availability: { tz_offset_minutes: 0, days: { [tomorrow]: { slots: [25] } } } } });
  eq('invalid calendar save rejected', r.json.error, 'invalid_availability');
  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: cust2Tok,
    body: { technician_id: techId, scheduled_at: tomorrow + 'T10:00:00.000Z', hours: 1,
      description: 'AC', address: 'Cairo', phone: '01000000002', customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City', building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice' } });
  eq('booking outside calendar rejected', r.json.error, 'slot_unavailable');
  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: cust2Tok,
    body: { technician_id: techId, scheduled_at: dayAfter + 'T09:00:00.000Z', hours: 1,
      description: 'AC', address: 'Cairo', phone: '01000000002', customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City', building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice' } });
  eq('booking on off day rejected', r.json.error, 'slot_unavailable');
  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: cust2Tok,
    body: { technician_id: techId, scheduled_at: new Date(Date.now() - 3600e3).toISOString(), hours: 1,
      description: 'AC', address: 'Cairo', phone: '01000000002', customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City', building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice' } });
  eq('booking in past rejected', r.json.error, 'invalid_schedule');
  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: cust2Tok,
    body: { technician_id: techId, scheduled_at: tomorrow + 'T09:00:00.000Z', hours: 1,
      description: 'AC', address: 'Cairo', phone: '01000000002', customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City', building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice' } });
  eq('booking at free slot created', r.status, 201);
  r = await call(bookings, 'POST', '/api/bookings?action=create', { token: custTok,
    body: { technician_id: techId, scheduled_at: tomorrow + 'T09:00:00.000Z', hours: 1,
      description: 'AC', address: 'Cairo', phone: '01000000001', customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City', building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice' } });
  eq('booking at booked slot rejected', r.json.error, 'technician_unavailable');
  r = await call(technicians, 'GET', '/api/technicians?action=availability&id=' + techId);
  eq('booked slot leaves earliest', r.json.earliest, tomorrow + 'T19:00:00.000Z');
  check('booked intervals exposed', r.json.booked.length >= 1, r.json.booked);
  r = await call(technicians, 'GET', '/api/technicians?action=list&country=Egypt');
  eq('list earliest excludes booked slot', r.json.technicians[0].next_available_at, tomorrow + 'T19:00:00.000Z');

  // Register/edit without a calendar must not wipe the saved one (new-tech
  // registration no longer sends availability at all -> legacy until saved).
  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { trade: 'ac', country: 'Egypt', city: 'Cairo', rate_pi_per_hour: '5',
      bio: 'AC specialist', full_name: 'Tech One', contact_phone: '01000000009' } });
  eq('profile save without calendar ok', r.status, 200);
  r = await call(technicians, 'GET', '/api/technicians?action=availability&id=' + techId);
  eq('calendar preserved when omitted', r.json.legacy, false);
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  check('no calendar in new-tech registration', appJs.includes('techFieldsHTML("rg", {}, true, false)'));
  check('calendar in Verified Technicians card', appJs.includes('calEditorHTML("vt"'));
  check('Verified Technicians calendar clicks bound', appJs.includes('["rg", "ed", "vt"].forEach'));
  check('calendar in edit only when verified', appJs.includes('techFieldsHTML("ed", mt, false, verified)'));
  check('Verified Technicians lists all verified profiles, own click edits',
    appJs.includes('function verifiedListHTML()') &&
    appJs.includes('state.verifiedTechs.map') &&
    appJs.includes('data-my-profile') && appJs.includes('data-edit-my-tech') &&
    appJs.includes('api("/api/technicians?action=list")'));
  check('customer calendar kept', appJs.includes('calCustomerHTML'));
  const payBookingJs = appJs.slice(appJs.indexOf('function payBooking'),
    appJs.indexOf('function onIncompletePayment'));
  const reauthAt = payBookingJs.indexOf('window.Pi.authenticate(["username", "payments", "wallet_address"], onIncompletePayment)');
  const serverCreateAt = payBookingJs.indexOf('api("/api/payments?action=create"');
  const createPaymentAt = payBookingJs.indexOf('window.Pi.createPayment');
  const paymentsApiJs = fs.readFileSync(path.join(__dirname, '..', 'api', 'payments.js'), 'utf8');
  const piLibJs = fs.readFileSync(path.join(__dirname, '..', 'lib', 'pi.js'), 'utf8');
  check('Pi PaymentDTO network names normalized before approve',
    paymentsApiJs.includes("'pi testnet': 'testnet'") &&
    paymentsApiJs.includes("'pi network': 'mainnet'"));
  check('Pi API calls time out before wallet approval expiry',
    piLibJs.includes('AbortSignal.timeout(8000)') && piLibJs.includes("'pi_api_timeout'"));
  check('sign-in requests wallet_address scope required for A2U recipient',
    (appJs.match(/Pi\.authenticate\(\["username", "payments", "wallet_address"\]/g) || []).length === 2);
  check('restored session without wallet forces one Pi re-authentication',
    appJs.includes('function ensureWalletScope()') &&
    appJs.includes('state.me.wallet_address || state.walletReauthTried') &&
    appJs.includes('return ensureWalletScope();'));
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  check('app.js cache-busting version bumped for calendar-only', indexHtml.includes('app.js?v=31'));
  const authApiJs = fs.readFileSync(path.join(__dirname, '..', 'api', 'auth.js'), 'utf8');
  check('client wallet accepted only with /v2/me scope proof + uid match + format',
    authApiJs.includes("(identity.scopes || []).includes('wallet_address')") &&
    authApiJs.includes("String(body.pi_uid || '') === identity.uid") &&
    authApiJs.includes('/^G[A-Z2-7]{55}$/') &&
    appJs.includes('pi_uid: user.uid || null'));
  check('admin payout shows last attempt time and Pi ids',
    appJs.includes('x.updated_at || x.created_at') && appJs.includes('x.pi_payment_id') && appJs.includes('x.txid'));
  check('A2U errors name the failed stage and safe Pi error code',
    piLibJs.includes("a2uError('create', err)") && piLibJs.includes("a2uError('submit', err)") &&
    piLibJs.includes("a2uError('complete', err)") && piLibJs.includes('data.error || data.code'));
  check('payBooking re-authenticates payments scope before server/Pi payment creation',
    reauthAt >= 0 && reauthAt < serverCreateAt && serverCreateAt < createPaymentAt &&
    payBookingJs.includes('String(user.uid) === String(me.pi_uid)') &&
    payBookingJs.includes('user.username === me.username'));

  console.log('== repair photos, document uploads, notifications, footer ==');
  const tinyJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  r = await call(bookings, 'GET', '/api/bookings?action=mine', { token: custTok });
  const anyBooking = (r.json.bookings || []).find(b => !['cancelled','declined','expired','refunded'].includes(b.status));
  check('repair photo target booking exists', !!anyBooking);
  if (anyBooking) {
    r = await call(bookings, 'POST', '/api/bookings?action=repair-photo', { token: custTok,
      body: { booking_id: anyBooking.id, kind: 'before', note: 'before fix', data_url: tinyJpeg } });
    eq('repair before photo accepted', r.status, 201);
    check('repair photo serialized on booking',
      (r.json.booking.repair_photos || []).some(x => x.kind === 'before' && x.data_url === tinyJpeg));
    r = await call(bookings, 'POST', '/api/bookings?action=repair-photo', { token: custTok,
      body: { booking_id: anyBooking.id, kind: 'middle', data_url: tinyJpeg } });
    eq('repair photo kind validated', r.status, 400);
    r = await call(bookings, 'POST', '/api/bookings?action=repair-photo', { token: cust2Tok,
      body: { booking_id: anyBooking.id, kind: 'after', data_url: tinyJpeg } });
    eq('repair photo participant only', r.status, 403);
  }
  r = await call(bookings, 'GET', '/api/bookings?action=notifications', { token: techTok });
  eq('notifications endpoint ok', r.status, 200);
  check('notifications are server events for the other party',
    Array.isArray(r.json.notifications) && r.json.notifications.length > 0 &&
    r.json.notifications.every(n => n.booking_id && n.event_type && n.created_at));
  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { trade: 'ac', country: 'Egypt', city: 'Cairo', rate_pi_per_hour: '5',
      bio: 'AC specialist', full_name: 'Tech One', contact_phone: '01000000009',
      documents: { id_photo: tinyJpeg, selfie: tinyJpeg, trade_proof: tinyJpeg } } });
  eq('technician document file upload accepted', r.status, 200);
  const { rows: docRows } = await query(
    "SELECT documents, storage_state FROM verifications ORDER BY created_at DESC LIMIT 1");
  check('document images stored inline for admin review',
    docRows[0] && docRows[0].documents.id_photo === tinyJpeg &&
    docRows[0].storage_state === 'inline_data_url');
  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { trade: 'ac', country: 'Egypt', city: 'Cairo', rate_pi_per_hour: '5',
      documents: { id_photo: 'data:text/plain;base64,AAAA' } } });
  eq('document image type validated', r.status, 400);
  check('footer privacy/terms links present',
    indexHtml.includes('https://motasemhamed.github.io/TrustFix/privacy-policy.html') &&
    indexHtml.includes('https://motasemhamed.github.io/TrustFix/terms-of-service.html'));
  check('notifications UI wired', appJs.includes('action=notifications') &&
    appJs.includes('function notificationsHTML()') && appJs.includes('unseenNotifications()'));
  check('repair photo UI wired', appJs.includes('action=repair-photo') &&
    appJs.includes('repairPhotoForm'));
  check('document upload UI wired', appJs.includes('rgIdFile') && appJs.includes('edIdFile'));


  console.log('== role home screen / Locate Me / admin guard ==');
  check('role buttons wired (ADMIN/CUSTOMER/TECHNICIAN)',
    appJs.includes('id="roleAdmin"') && appJs.includes('id="roleCustomer"') &&
    appJs.includes('id="roleTechnician"') && appJs.includes('go("customer")') &&
    appJs.includes('go("tech")'));
  check('role labels en + ar', (() => {
    const i18n = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8');
    return i18n.includes('roleAdmin:"ADMIN"') && i18n.includes('roleCustomer:"CUSTOMER"') &&
      i18n.includes('roleTechnician:"TECHNICIAN"') && i18n.includes('roleCustomer:"عميل"') &&
      i18n.includes('locateMe:"Locate Me"') && i18n.includes('locateMe:"حدّد موقعي"');
  })());
  check('Locate Me uses real geolocation + free no-key reverse geocode',
    appJs.includes('navigator.geolocation.getCurrentPosition') &&
    appJs.includes('api.bigdatacloud.net/data/reverse-geocode-client') &&
    appJs.includes('id="locateBtn"') && appJs.includes('id="locCountry"') &&
    appJs.includes('id="locCity"') && appJs.includes('id="locDistrict"') &&
    appJs.includes('locateDenied'));
  check('admin entry checks server before opening panel',
    appJs.includes('function openAdmin()') &&
    appJs.indexOf('api("/api/admin?action=dashboard")') < appJs.indexOf('go("admin")', appJs.indexOf('function openAdmin()')) &&
    appJs.includes('adminDenied'));
  r = await call(admin, 'GET', '/api/admin?action=dashboard', { token: custTok });
  eq('non-authorized UID admin entry refused, no data', r.status, 403);
  check('403 admin response carries no dashboard data', !r.json.dashboard && !r.json.technicians);


  console.log('== phase 3: district, filters, compare, earliest ==');
  const profBase = { trade: 'ac', country: 'Egypt', city: 'Cairo', rate_pi_per_hour: '5',
    years_experience: 6, bio: 'AC specialist', full_name: 'Tech One',
    contact_phone: '01000000009', area: 'Nasr City' };
  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { ...profBase, service_areas: ['Heliopolis', 'Maadi'], extra_trades: ['plumber'],
      facebook_url: 'https://facebook.com/techone', telegram_url: 'https://t.me/techone' } });
  eq('extended profile saved', r.status, 200);
  eq('extra trades stored', JSON.stringify(r.json.technician.extra_trades), '["plumber"]');
  eq('service districts stored', JSON.stringify(r.json.technician.service_areas), '["Heliopolis","Maadi"]');
  check('pi uid exposed on profile', !!r.json.technician.pi_uid, r.json.technician.pi_uid);
  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { ...profBase, facebook_url: 'https://example.com/techone' } });
  eq('non-facebook link rejected', r.json.error, 'invalid_facebook_url');
  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { ...profBase, extra_trades: ['not-a-trade'] } });
  eq('extra trade outside the 150 rejected', r.json.error, 'invalid_extra_trades');
  r = await call(technicians, 'GET', '/api/technicians?action=list&country=Egypt&city=Cairo&trade=plumber');
  check('search finds technician by extra trade',
    r.json.technicians.some(t => t.id === techId), r.json.technicians.map(t => t.id));
  r = await call(technicians, 'GET', '/api/technicians?action=list&trade=ac&area=Heliopolis');
  check('district filter matches service districts',
    r.json.technicians.some(t => t.id === techId));
  r = await call(technicians, 'GET', '/api/technicians?action=list&trade=ac&area=Zamalek');
  eq('district filter excludes other districts', r.json.technicians.length, 0);
  r = await call(technicians, 'GET', '/api/technicians?action=list&trade=ac&min_rate=6');
  eq('min rate filter excludes', r.json.technicians.length, 0);
  r = await call(technicians, 'GET', '/api/technicians?action=list&trade=ac&max_rate=5');
  check('max rate filter includes', r.json.technicians.some(t => t.id === techId));
  r = await call(technicians, 'GET', '/api/technicians?action=list&trade=ac&min_rating=2.5');
  check('min rating filter uses real ratings', r.json.technicians.some(t => t.id === techId));
  r = await call(technicians, 'GET', '/api/technicians?action=list&trade=ac&min_years=10');
  eq('min experience filter excludes', r.json.technicians.length, 0);
  r = await call(technicians, 'GET', '/api/technicians?action=list&trade=ac&min_years=6');
  check('min experience filter includes', r.json.technicians.some(t => t.id === techId));
  r = await call(technicians, 'GET', '/api/technicians?action=list&trade=ac&available_within_days=3');
  check('availability filter includes earliest within 3 days',
    r.json.technicians.some(t => t.id === techId && t.next_available_at));
  r = await call(technicians, 'GET', '/api/technicians?action=list&trade=ac&min_rate=abc');
  eq('invalid filter rejected', r.json.error, 'invalid_filter');
  check('compare UI wired (pick up to 3, real table)',
    appJs.includes('data-compare=') && appJs.includes('function compareHTML()') &&
    appJs.includes('state.compare.length >= 3') && appJs.includes('compare-table'));
  check('filter UI wired to API params',
    appJs.includes('id="fMinRate"') && appJs.includes('id="fAvail"') &&
    appJs.includes('available_within_days=') && appJs.includes('min_rating='));
  check('earliest slot always shown on card', appJs.includes('earliestTxt(tech)'));
  check('district field in booking form', appJs.includes('id="bDistrict"') &&
    appJs.includes('district: $("#bDistrict")'));

  console.log('== availability calendar only (work schedule removed) ==');
  const legacyAllOff = { paused: true, vacations: [],
    weekly: { 0: { off: true }, 1: { off: true }, 2: { off: true }, 3: { off: true },
      4: { off: true }, 5: { off: true }, 6: { off: true } } };
  eq('legacy work schedule never blocks calendar slots',
    JSON.stringify(availLib.slotStartsForDate(
      { tz_offset_minutes: 0, days: { [dayAfter]: { slots: [9, 11, 13] } },
        schedule: legacyAllOff }, dayAfter)), '[9,11,13]');
  r = await call(technicians, 'POST', '/api/technicians?action=update-profile', { token: techTok,
    body: { ...profBase, availability: { tz_offset_minutes: 0,
      days: { [tomorrow]: { off: true }, [dayAfter]: { slots: [9, 11, 13, 15, 17, 19] } },
      schedule: legacyAllOff } } });
  eq('calendar saved, legacy schedule dropped', r.status, 200);
  check('saved availability has no schedule', !('schedule' in (r.json.technician.availability || {})));
  eq('earliest is first free calendar slot', r.json.technician.next_available_at,
    dayAfter + 'T09:00:00.000Z');
  r = await call(technicians, 'GET', '/api/technicians?action=availability&id=' + techId);
  eq('availability endpoint earliest from calendar', r.json.earliest, dayAfter + 'T09:00:00.000Z');
  check('picker days are the dated calendar',
    !!(r.json.availability.days[dayAfter] && r.json.availability.days[dayAfter].slots.includes(13)) &&
    !('schedule' in r.json.availability));
  const bookAt = (tok, when, hours) => call(bookings, 'POST', '/api/bookings?action=create',
    { token: tok, body: { technician_id: techId, scheduled_at: when, hours,
      description: 'AC', district: 'Nasr City', address: 'Cairo', phone: '01000000001',
      customer_name: 'Customer One', customer_country: 'Egypt', customer_city: 'Cairo',
      building_no: '12', floor_apartment: '3 / 7', extra_instructions: 'Ring twice' } });
  r = await bookAt(cust2Tok, tomorrow + 'T11:00:00.000Z', 1);
  eq('booking on calendar-off day rejected', r.json.error, 'slot_unavailable');
  r = await bookAt(custTok, dayAfter + 'T13:00:00.000Z', 1);
  eq('booking on free calendar slot created', r.status, 201);
  eq('booking district stored', r.json.booking.district, 'Nasr City');
  const cust3Tok = (await signIn('tok-logout')).json.session_token;
  r = await bookAt(cust3Tok, dayAfter + 'T13:00:00.000Z', 1);
  eq('overlapping booking rejected', r.json.error, 'technician_unavailable');
  r = await call(technicians, 'GET', '/api/technicians?action=list&trade=ac&available_within_days=7');
  check('availability filter includes calendar technician',
    r.json.technicians.some(t => t.id === techId && t.next_available_at));
  check('no work schedule editor in UI',
    !appJs.includes('scheduleHTML') && !appJs.includes('saveSchedule') &&
    !appJs.includes('workSchedule') && appJs.includes('function calNormalize(avail, editor)'));
  check('extended profile fields in tech form',
    appJs.includes('ExtraTrades') && appJs.includes('ServiceAreas') &&
    appJs.includes('extra_trades:') && appJs.includes('service_areas:'));


  console.log('== side menu: profile / preferences / history / help / support ==');
  check('side drawer left with UID copy wired',
    appJs.includes('id="sideDrawer"') || appJs.includes("drawer.id = \"sideDrawer\""));
  check('drawer items profile/preferences/history/help/support',
    ['"profile"', '"preferences"', '"history"', '"help"', '"support"']
      .every(v => appJs.includes('data-side-view') && appJs.includes(v)));
  check('copy UID uses clipboard with fallback',
    appJs.includes('navigator.clipboard.writeText') && appJs.includes('execCommand("copy")'));
  check('preferences theme + accent saved and applied',
    appJs.includes('tf_prefs') && appJs.includes('data-pref-theme') &&
    appJs.includes('data-pref-accent') && appJs.includes('applyPrefs()'));
  check('history from real bookings with result',
    appJs.includes('function historyHTML()') && appJs.includes('previousMaintenances') &&
    appJs.includes('historyCardHTML'));
  check('help explains guarantee/release/dispute',
    appJs.includes('helpGuarantee') && appJs.includes('helpDispute'));
  check('support form limits 140/1000 with counters',
    appJs.includes('maxlength="140"') && appJs.includes('maxlength="1000"') &&
    appJs.includes('supSubjectCount') && appJs.includes('supDetailsCount'));
  check('support mainnet mailto honest, staging server endpoint',
    appJs.includes('mailto:motasemhamed@gmail.com') &&
    appJs.includes('/api/auth?action=support-message') &&
    appJs.includes('support_mail_not_configured'));
  const supportLib = require('../lib/support');
  eq('support subject over 140 rejected by validator',
    supportLib.validateSupport({ name: 'Test User', phone: '01000000001',
      email: 'a@b.com', subject: 'x'.repeat(141), details: 'd' }), null);
  eq('support details over 1000 rejected by validator',
    supportLib.validateSupport({ name: 'Test User', phone: '01000000001',
      email: 'a@b.com', subject: 's', details: 'x'.repeat(1001) }), null);
  eq('support bad email rejected by validator',
    supportLib.validateSupport({ name: 'Test User', phone: '01000000001',
      email: 'not-an-email', subject: 's', details: 'd' }), null);
  r = await call(auth, 'POST', '/api/auth?action=support-message', { token: custTok,
    body: { name: 'Test User', phone: '01000000001', email: 'a@b.com',
      subject: 'Need help', details: 'Booking question' } });
  eq('support message sent via server mail', r.json.sent, true);
  eq('support email addressed to owner', r.json.to, 'motasemhamed@gmail.com');
  check('support mail adapter received exact fields',
    global.__supportSent && global.__supportSent.msg.subject === 'Need help' &&
    global.__supportSent.msg.phone === '01000000001');
  const { rows: supRows } = await query(
    "SELECT details FROM audit_events WHERE action='support_message' ORDER BY created_at DESC LIMIT 1");
  check('support message stored on server', supRows.length === 1 &&
    supRows[0].details.subject === 'Need help');
  r = await call(auth, 'POST', '/api/auth?action=support-message',
    { body: { name: 'T', phone: '1', email: 'bad', subject: '', details: '' } });
  eq('invalid support message rejected 400', r.status, 400);
  r = await call(auth, 'POST', '/api/auth?action=update-profile', { token: custTok,
    body: { full_name: 'Customer One', phone: '01000000002', country: 'Egypt', city: 'Cairo' } });
  eq('profile save works', r.status, 200);
  eq('profile saved name returned', r.json.user.full_name, 'Customer One');
  r = await call(bookings, 'GET', '/api/bookings?action=mine', { token: custTok });
  check('history source bookings returned', Array.isArray(r.json.bookings) && r.json.bookings.length > 0);

  const stylesCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  check('top bar menu button in header flow, not fixed overlay',
    appJs.includes('topIn.insertBefore(btn, topIn.firstChild)') &&
    stylesCss.includes('#sideMenuBtn { position: static;'));
  check('top bar two organised rows on phones',
    stylesCss.includes('"brand brand brand brand" "menu toggle select auth"') &&
    stylesCss.includes('.top-actions { display: contents; }'));
  check('nav tabs equal width, no overflow',
    stylesCss.includes('grid-auto-columns: minmax(0, 1fr)') &&
    stylesCss.includes('text-overflow: ellipsis'));

  check('click sound sample 10 embedded, throttled, mutable in preferences',
    appJs.includes('sample 10 gentle chime') && appJs.includes('data:audio/wav;base64,') &&
    appJs.includes('now - lastClickAt < 250') && appJs.includes('data-pref-sound') &&
    appJs.includes('sound: p.sound !== false'));

  check('no bottom duplicate language/sign-in; top bar keeps both',
    !appJs.includes('data-role-lang') && !appJs.includes('roleSignIn') &&
    !appJs.includes('role-signin') &&
    indexHtml.includes('data-set-lang="ar"') && indexHtml.includes('data-set-lang="en"') &&
    indexHtml.includes('id="signInBtn"'));
  const customerJs = appJs.slice(appJs.indexOf('function customerHTML'),
    appJs.indexOf('function techResultsHTML'));
  check('customer page is todays page, not legacy hero landing',
    customerJs.includes('customer-view') && customerJs.includes('id="locateBtn"') &&
    customerJs.includes('locateCardHTML()') && customerJs.includes('id="finderForm"') &&
    customerJs.includes('tradeSearchBox("fTrade")') &&
    !appJs.includes('heroFind') && !appJs.includes('heroTech') &&
    !appJs.includes('homeHTML'));
  check('customer buttons wired: locate, apply, bookings, filters, compare',
    appJs.includes('$("#locateBtn").addEventListener("click", locateMe)') &&
    appJs.includes('$("#customerBookings")') &&
    appJs.includes('$("#finderForm").addEventListener("submit"') &&
    appJs.includes('data-compare=') &&
    appJs.includes('closest("[data-trade-search]")'));
  check('todays chrome on customer page: drawer, prefs, history, help, support, click',
    appJs.includes('sideDrawer') && appJs.includes('data-pref-theme') &&
    appJs.includes('data-pref-accent') && appJs.includes('function historyHTML()') &&
    appJs.includes('function supportHTML()') && appJs.includes('gentle chime') &&
    appJs.includes('copyUid'));

  check('customer booking form: details + saved addresses wired',
    appJs.includes('field("bCustName"') && appJs.includes('field("bPhone"') &&
    appJs.includes('field("bCustCountry"') && appJs.includes('field("bCustCity"') &&
    appJs.includes('id="bDistrict"') && appJs.includes('field("bBuilding"') &&
    appJs.includes('field("bFloorApt"') && appJs.includes('id="bInstructions"') &&
    appJs.includes('id="bSaved"') && appJs.includes('id="bSaveAddr"') &&
    appJs.includes('action=addresses') && appJs.includes('action=save-address') &&
    appJs.includes('action=delete-address') &&
    appJs.includes('addressesNoteDevice') && appJs.includes('addressesNoteServer'));
  check('card + profile buttons: view profile / book technician, full profile fields',
    appJs.includes('t("viewProfile")') && appJs.includes('t("bookTech")') &&
    appJs.includes('t("servicePlaces")') && appJs.includes('contact_email') &&
    appJs.includes('t("verificationStatus")') && appJs.includes('t("totalFormula")'));
  // Mainnet local layer, executed for real from the published root page.
  const rootHtml = fs.readFileSync(fs.existsSync(path.join(__dirname, 'root-index.html'))
    ? path.join(__dirname, 'root-index.html')
    : path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const localStart = rootHtml.indexOf('/* TrustFix Mainnet local data layer.');
  const localEnd = rootHtml.indexOf('/* TrustFix public SPA.');
  check('mainnet local layer present in root page', localStart > 0 && localEnd > localStart);
  const localJs = rootHtml.slice(rootHtml.lastIndexOf('<script>', localStart) + 8,
    rootHtml.lastIndexOf('</script>', localEnd));
  const store = {};
  const localStorageStub = { getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; } };
  const windowStub = { fetch: async () => { throw new Error('no network in local test'); } };
  new Function('window', 'localStorage', 'location', 'Response', localJs)(
    windowStub, localStorageStub, { origin: 'https://trustfix4873.pinet.com' }, Response);
  const localCall = async (path2, method, body) => {
    const res = await windowStub.fetch(path2,
      { method: method || 'GET', body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  let lr = await localCall('/api/auth?action=verify', 'POST',
    { pi_uid: 'uid-local-cust', username: 'localcust' });
  localStorageStub.setItem('tf_session_token', lr.json.session_token);
  const localCust = { customer_name: 'Local Customer', phone: '01000000003',
    customer_country: 'Egypt', customer_city: 'Cairo', district: 'Nasr City',
    address: '5 Local St', building_no: '5', floor_apartment: '1 / 2',
    extra_instructions: 'Call first' };
  lr = await localCall('/api/auth?action=save-address', 'POST',
    { ...localCust, label: 'Home' });
  eq('mainnet saved address stored on device', lr.status, 200);
  const localAddrId = lr.json.address.id;
  lr = await localCall('/api/auth?action=addresses');
  eq('mainnet saved addresses listed', lr.json.addresses.length, 1);
  lr = await localCall('/api/technicians?action=list&country=Egypt&city=Cairo');
  check('mainnet list shows verified seed technicians only',
    lr.json.technicians.length >= 1 &&
    lr.json.technicians.every(x => x.verification_status === 'verified'));
  check('150 profession profiles, rates 1.5-5, photos resolved',
    lr.json.technicians.filter(x => String(x.username).startsWith('tfseed')).length >= 20 &&
    lr.json.technicians.every(x => Number(x.rate_pi_per_hour) >= 1.5 && Number(x.rate_pi_per_hour) <= 5) &&
    lr.json.technicians.filter(x => String(x.username).startsWith('tfseed'))
      .every(x => String(x.photo_url).startsWith('data:image/jpeg') && x.next_available_at));
  const seedTechId = (lr.json.technicians.find(x => !String(x.username).startsWith('tfseed')) || lr.json.technicians[0]).id;
  const localDb = JSON.parse(store.tf_mainnet_db_v1);
  localDb.techs.forEach(x => { if (String(x.id) === String(seedTechId)) x.availability = null; });
  store.tf_mainnet_db_v1 = JSON.stringify(localDb);
  const localWhen = new Date(Date.now() + 3 * 86400e3).toISOString();
  lr = await localCall('/api/bookings?action=create', 'POST',
    { technician_id: seedTechId, scheduled_at: localWhen, hours: 2,
      description: 'AC', address: 'x', phone: '01000000003' });
  eq('mainnet booking without customer details rejected',
    lr.json.error, 'invalid_customer_details');
  lr = await localCall('/api/bookings?action=create', 'POST',
    { technician_id: seedTechId, scheduled_at: localWhen, hours: 2,
      description: 'AC check', ...localCust });
  eq('mainnet booking with customer details created', lr.json.booking.status, 'requested');
  check('mainnet booking carries customer fields + total rate x hours',
    lr.json.booking.customer_name === 'Local Customer' &&
    lr.json.booking.building_no === '5' &&
    lr.json.booking.extra_instructions === 'Call first' &&
    lr.json.booking.total_pi === Math.round(lr.json.booking.rate_pi_per_hour * 2 * 10000) / 10000);
  const localBookingId = lr.json.booking.id;
  lr = await localCall('/api/bookings?action=accept', 'POST', { booking_id: localBookingId });
  eq('mainnet customer cannot accept own booking', lr.status, 403);
  lr = await localCall('/api/bookings?action=work-done', 'POST', { booking_id: localBookingId });
  eq('mainnet customer cannot mark work done', lr.status, 403);
  const localCustToken = localStorageStub.getItem('tf_session_token');
  const localTechUid = JSON.parse(store.tf_mainnet_db_v1).bookings
    .find(b => String(b.id) === String(localBookingId)).technician_uid;
  await localCall('/api/auth?action=verify', 'POST',
    { pi_uid: localTechUid, username: 'seedtech' });
  localStorageStub.setItem('tf_session_token', localTechUid);
  lr = await localCall('/api/bookings?action=work-done', 'POST', { booking_id: localBookingId });
  eq('mainnet work-done before payment rejected', lr.status, 409);
  lr = await localCall('/api/bookings?action=accept', 'POST', { booking_id: localBookingId });
  eq('mainnet technician accepts booking', lr.json.booking.status, 'accepted');
  check('mainnet technician sees customer details after accept',
    lr.json.booking.customer_name === 'Local Customer' &&
    lr.json.booking.address === '5 Local St' &&
    lr.json.booking.floor_apartment === '1 / 2');
  // Calendar Save regression: validDateL must exist in the local layer;
  // saving free slots + an off day as the technician must succeed.
  const calDays = {};
  for (let i = 0; i < 14; i++) {
    const dstr = new Date(Date.now() + i * 86400e3).toISOString().slice(0, 10);
    calDays[dstr] = i === 2 ? { off: true } : { slots: [9, 11, 13, 15, 19] };
  }
  lr = await localCall('/api/technicians?action=mine');
  const localMt = lr.json.technician;
  lr = await localCall('/api/technicians?action=update-profile', 'POST', {
    trade: localMt.trade, country: localMt.country, city: localMt.city,
    area: localMt.area || '', rate_pi_per_hour: localMt.rate_pi_per_hour,
    years_experience: localMt.years_experience || 0, bio: localMt.bio || '',
    full_name: localMt.full_name || '', contact_phone: localMt.contact_phone || '',
    availability: { tz_offset_minutes: 120, days: calDays },
    availability_note: localMt.availability_note || '',
    facebook_url: localMt.facebook_url || '', telegram_url: localMt.telegram_url || '',
    extra_trades: localMt.extra_trades || [], service_areas: localMt.service_areas || [],
    photo_url: null });
  eq('mainnet calendar save succeeds (no local_error)', lr.status, 200);
  check('mainnet calendar save persists 14 days incl. off day',
    !!lr.json.technician && !!lr.json.technician.availability &&
    Object.keys(lr.json.technician.availability.days).length === 14 &&
    Object.values(lr.json.technician.availability.days).some(d => d.off === true));
  lr = await localCall('/api/technicians?action=update-profile', 'POST', {
    availability: { tz_offset_minutes: 120, days: { '2027-02-30': { slots: [9] } } } });
  eq('mainnet invalid calendar date rejected', lr.json.error, 'invalid_availability');
  localStorageStub.setItem('tf_session_token', localCustToken);
  lr = await localCall('/api/bookings?action=notifications');
  check('mainnet customer notified of acceptance',
    lr.json.notifications.some(n => String(n.booking_id) === String(localBookingId) &&
      n.event_type === 'accepted'));
  lr = await localCall('/api/payments?action=create', 'POST', { booking_id: localBookingId });
  eq('mainnet payments honestly not activated', lr.json.error, 'payments_not_activated');
  lr = await localCall('/api/auth?action=delete-address', 'POST', { id: localAddrId });
  eq('mainnet saved address deleted', lr.status, 200);
  lr = await localCall('/api/auth?action=addresses');
  eq('mainnet saved addresses empty after delete', lr.json.addresses.length, 0);

  console.log('== append-only guard ==');
  let appendOnly = false;
  try { await query("UPDATE escrow_events SET amount_stroops=0"); } catch { appendOnly = true; }
  check('escrow_events append-only', appendOnly);

  await getPool().end();
  await pg.stop();
  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch(err => { console.error('FATAL', err); process.exit(1); });
