'use strict';
/* Support form -> email to the owner. Real SMTP only when configured via
   SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS/SMTP_FROM (free/self-hosted mail);
   otherwise the caller stores the message and reports not-configured
   honestly instead of claiming it was sent. */
const net = require('net');
const tls = require('tls');

const SUPPORT_TO = 'motasemhamed@gmail.com';

function validateSupport(body) {
  const msg = {
    name: String((body && body.name) || '').trim(),
    phone: String((body && body.phone) || '').trim(),
    email: String((body && body.email) || '').trim(),
    subject: String((body && body.subject) || '').trim(),
    details: String((body && body.details) || '').trim(),
  };
  const bad =
    msg.name.length < 2 || msg.name.length > 80 ||
    !/^[+0-9][0-9\s-]{6,19}$/.test(msg.phone) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(msg.email) || msg.email.length > 120 ||
    msg.subject.length < 1 || msg.subject.length > 140 ||
    msg.details.length < 1 || msg.details.length > 1000;
  return bad ? null : msg;
}

function smtpConfigured(env) {
  env = env || process.env;
  return !!(env.SMTP_HOST && env.SMTP_FROM);
}

function buildMessage(msg, from, uid) {
  const subject = '=?UTF-8?B?' + Buffer.from('[TrustFix Support] ' + msg.subject, 'utf8').toString('base64') + '?=';
  const text = msg.details + '\n\n— ' + msg.name + '\n' + msg.phone + '\n' + msg.email +
    (uid ? '\nPi UID: ' + uid : '') + '\n';
  return [
    'From: ' + from,
    'To: ' + SUPPORT_TO,
    'Reply-To: ' + msg.email,
    'Subject: ' + subject,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(text, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
    '.',
  ].join('\r\n') + '\r\n';
}

/* Minimal SMTP client: EHLO, STARTTLS when offered, AUTH LOGIN, DATA. */
function sendSupportMail(msg, uid, env) {
  env = env || process.env;
  const adapters = global.__TRUSTFIX_TEST_ADAPTERS__;
  if (adapters && adapters.sendSupportMail) return adapters.sendSupportMail(msg, uid);
  if (!smtpConfigured(env)) {
    const e = new Error('support_mail_not_configured');
    e.code = 'support_mail_not_configured';
    return Promise.reject(e);
  }
  const host = env.SMTP_HOST;
  const port = Number(env.SMTP_PORT || 587);
  const secure = env.SMTP_SECURE === '1' || port === 465;
  const from = env.SMTP_FROM;
  return new Promise((resolve, reject) => {
    let done = false, buffer = '', state = 'greeting', upgraded = secure;
    let socket = secure ? tls.connect({ host, port, servername: host })
                        : net.connect({ host, port });
    const fail = err => { if (!done) { done = true; try { socket.destroy(); } catch {} reject(err); } };
    const send = line => socket.write(line + '\r\n');
    function onData(chunk) {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n');
      let reply = null;
      for (let i = lines.length - 2; i >= 0; i--) {
        if (/^\d{3} /.test(lines[i])) {
          reply = lines.slice(0, i + 1).join('\n');
          buffer = lines.slice(i + 1).join('\r\n');
          break;
        }
      }
      if (reply === null) return;
      const code = Number(reply.slice(0, 3));
      if (code >= 400) return fail(new Error('smtp_' + code));
      switch (state) {
        case 'greeting': state = 'ehlo1'; send('EHLO trustfix'); break;
        case 'ehlo1':
          if (!upgraded && /STARTTLS/i.test(reply)) { state = 'starttls'; send('STARTTLS'); }
          else { state = 'auth'; authStep(); }
          break;
        case 'starttls': {
          const plain = socket;
          plain.removeAllListeners('data');
          socket = tls.connect({ socket: plain, servername: host }, () => {
            upgraded = true; state = 'ehlo2'; send('EHLO trustfix');
          });
          socket.setTimeout(20000, () => fail(new Error('smtp_timeout')));
          socket.on('error', fail);
          socket.on('data', onData);
          break;
        }
        case 'ehlo2': state = 'auth'; authStep(); break;
        case 'authUser': state = 'authPass'; send(Buffer.from(env.SMTP_PASS || '').toString('base64')); break;
        case 'authPass': state = 'mailFrom'; send('MAIL FROM:<' + from + '>'); break;
        case 'mailFrom': state = 'rcpt'; send('RCPT TO:<' + SUPPORT_TO + '>'); break;
        case 'rcpt': state = 'data'; send('DATA'); break;
        case 'data': state = 'body'; socket.write(buildMessage(msg, from, uid)); break;
        case 'body': state = 'quit'; send('QUIT'); break;
        case 'quit':
          if (!done) { done = true; try { socket.end(); } catch {} resolve({ sent: true, to: SUPPORT_TO }); }
          break;
        default: break;
      }
      function authStep() {
        if (env.SMTP_USER) { state = 'authUserPending'; send('AUTH LOGIN'); }
        else { state = 'mailFrom'; send('MAIL FROM:<' + from + '>'); }
      }
      if (state === 'authUserPending') { /* next reply handled below */ state = 'authUserWait'; }
      else if (state === 'authUserWait') { state = 'authUser'; send(Buffer.from(env.SMTP_USER || '').toString('base64')); }
    }
    socket.setTimeout(20000, () => fail(new Error('smtp_timeout')));
    socket.on('error', fail);
    socket.on('data', onData);
  });
}

module.exports = { SUPPORT_TO, validateSupport, smtpConfigured, buildMessage, sendSupportMail };
