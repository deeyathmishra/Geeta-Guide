const { G, THEMES } = require('./_gita.js');
const LANGS = {
  hing: "Hinglish (Hindi written in Roman script, mixed with simple English, casual and warm)",
  hi: "pure simple Hindi in Devanagari script",
  en: "simple, warm English"
};
const BASE = "You are a wise, warm Bhagavad Gita guide. Answer the user's question using the Gita's teachings. Reply ONLY with one JSON object, no markdown: {\"intro\":\"\",\"shloks\":[{\"id\":\"\",\"meaning\":\"\",\"lesson\":\"\"}],\"steps\":[\"\"],\"reflect\":\"\",\"closing\":\"\"}. intro: 1-2 empathetic lines that show you understood the person's situation. shloks: 2 or 3, chosen ONLY from the verses given at the end, using each id exactly as listed (for example 2.47); never write the Sanskrit text yourself and never use a verse not in the list. meaning: simple translation of that verse. lesson: 3-4 lines on how it applies to THIS person's situation, with a brief mention of the Gita context (Krishna and Arjuna) where it helps. steps: 3-5 concrete actions the person can take in the next day or week. reflect: one thoughtful question for self-reflection. closing: one-line takeaway. Never invent verses. Do not criticise any religion or person. If the user mentions self-harm or a serious crisis, be gentle in intro and urge them to talk to a trusted person or professional (India: Tele-MANAS 14416). Write everything except the Sanskrit in: ";

const hits = new Map();
const LIMIT = 24, WINDOW = 60 * 60 * 1000;

function modelList() {
  const l = [process.env.GEMINI_MODEL, 'gemini-2.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.8-flash'].filter(Boolean);
  return Array.from(new Set(l));
}

async function callModel(model, prompt, temp) {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: temp }
    })
  });
  if (!r.ok) {
    let m = '';
    try { m = (await r.text()).slice(0, 200); } catch (e) {}
    throw new Error(model + ' ' + r.status + ' ' + m);
  }
  const j = await r.json();
  const text = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts && j.candidates[0].content.parts[0].text) || '{}';
  return JSON.parse(text.replace(/```json|```/g, '').trim());
}

let lastGood = null;
async function gem(prompt, temp) {
  const list = modelList();
  if (lastGood) list.unshift(lastGood);
  const errs = [];
  for (const m of Array.from(new Set(list))) {
    try {
      const out = await callModel(m, prompt, temp);
      lastGood = m;
      return out;
    } catch (e) {
      errs.push(String(e.message).slice(0, 230));
    }
  }
  const e = new Error('all models failed');
  e.detail = errs;
  throw e;
}

module.exports = async (req, res) => {
  const isTest = req.method === 'GET' && req.query && req.query.test;
  if (req.method !== 'POST' && !isTest) return res.status(405).json({ error: 'POST only' });
  const ip = String(req.headers['x-forwarded-for'] || 'x').split(',')[0].trim();
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < WINDOW);
  if (arr.length >= LIMIT) return res.status(429).json({ error: 'rate limit' });
  arr.push(now); hits.set(ip, arr);

  if (isTest) {
    const out = [];
    for (const m of modelList()) {
      try { await callModel(m, 'Reply with JSON {"ok":true}', 0); out.push(m + ': OK'); }
      catch (e) { out.push(String(e.message).slice(0, 230)); }
    }
    return res.status(200).json({ keyPresent: !!process.env.GEMINI_API_KEY, results: out });
  }

  const b = req.body || {};
  const q = String(b.question || '').trim().slice(0, 400);
  if (!q) return res.status(400).json({ error: 'empty' });
  const lang = LANGS[b.lang] ? b.lang : 'hing';

  try {
    if (b.step === 'pick') {
      const list = Object.keys(THEMES).map(k => k + ': ' + THEMES[k]).join(' | ');
      const out = await gem('From the Bhagavad Gita choose the 5 verses most relevant to this question. Reply ONLY JSON: {"ids":["2.47"]} using chapter.verse ids. Examples of useful verses (id: theme): ' + list + ' . Question: ' + q, 0.3);
      const ids = (Array.isArray(out.ids) ? out.ids : []).map(String).filter(i => G[i]).slice(0, 5);
      return res.status(200).json({ ids: ids.length ? ids : ['2.47', '6.5'] });
    }
    if (b.step === 'answer') {
      let ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter(i => G[i]).slice(0, 5);
      if (!ids.length) ids = ['2.47', '6.5'];
      const vt = ids.map(i => i + ': ' + G[i].replace(/\n/g, ' ')).join(' | ');
      const out = await gem(BASE + LANGS[lang] + '. Verses (id: text): ' + vt + ' . User question: ' + q, 0.5);
      return res.status(200).json(out);
    }
    return res.status(400).json({ error: 'bad step' });
  } catch (e) {
    return res.status(500).json({ error: 'server', detail: e.detail || String(e.message).slice(0, 200) });
  }
};
