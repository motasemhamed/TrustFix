'use strict';
// AI arbitration recommendation only — never decides, never moves money.
const { testAdapters } = require('./config');
const { ApiError } = require('./http');
function aiConfigured() { return !!(process.env.AI_API_KEY || (testAdapters() && testAdapters().aiRecommend)); }
async function aiRecommend(context) {
  const t = testAdapters();
  if (t && t.aiRecommend) return t.aiRecommend(context);
  if (!process.env.AI_API_KEY) throw new ApiError(503, 'ai_not_configured');
  const model = process.env.AI_MODEL || 'gemini-2.5-flash';
  const prompt = 'You are an impartial home-services dispute analyst for TrustFix. ' +
    'Analyze the booking and evidence references below and recommend ONE of: release, full_refund, partial_refund. ' +
    'Reply with strict JSON: {"recommendation":"release|full_refund|partial_refund","refund_amount_pi":null,"confidence":0.0,"reasoning":"..."}. ' +
    'Your output is a recommendation only; a human admin decides.\n\n' + JSON.stringify(context);
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.AI_API_KEY },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json' } }),
  });
  if (!res.ok) throw new ApiError(502, 'ai_provider_error', 'AI provider returned ' + res.status);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '';
  try { return JSON.parse(text); } catch { return { recommendation: null, reasoning: text }; }
}
module.exports = { aiConfigured, aiRecommend };
