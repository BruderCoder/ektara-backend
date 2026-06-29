/**
 * Ektara AI — backend
 * ---------------------------------------------------------------
 * One job: take a raw spoken/typed journal transcript and return
 *   1) formatted   — same wording & meaning, lightly cleaned up
 *   2) summary     — a genuine 2nd-person summary, written in OpenAI's GPT
 *
 * The OpenAI API key lives ONLY here, in this server's environment.
 * It is never sent to, or visible from, the browser.
 * ---------------------------------------------------------------
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const OpenAI = require('openai');

const app = express();
const PORT = process.env.PORT || 3001;

if (!process.env.OPENAI_API_KEY) {
  console.error('Missing OPENAI_API_KEY. Set it in your environment or a .env file before starting the server.');
  process.exit(1);
}

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: 'https://openrouter.ai/api/v1',
  defaultHeaders: {
    'HTTP-Referer': 'https://ektara-backend.onrender.com',
    'X-Title': 'Ektara',
  },
});

// Allow requests from any origin by default (fine for a prototype).
// Tighten this to your actual frontend's domain before going further than a prototype.
app.use(cors());
app.use(express.json({ limit: '200kb' }));

// Lightweight shared-secret check. Not real user auth — just stops randoms who
// find your backend URL from spending your OpenAI credits. Set APP_SHARED_SECRET
// in your environment, and send the same value as 'x-app-secret' from the frontend.
const SHARED_SECRET = process.env.APP_SHARED_SECRET || null;
app.use((req, res, next) => {
  if (req.path === '/health') return next(); // health checks stay open
  if (!SHARED_SECRET) return next(); // not configured — allow through (dev convenience)
  if (req.get('x-app-secret') !== SHARED_SECRET) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }
  next();
});

// simple request logging, useful while debugging deploys
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
  next();
});

app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'ektara-backend' });
});

/**
 * POST /process-entry
 * body: { raw: string }
 * returns: { formatted: string, summary: string }
 */
app.post('/process-entry', async (req, res) => {
  const raw = (req.body && req.body.raw ? String(req.body.raw) : '').trim();

  if (!raw) {
    return res.status(400).json({ error: 'Missing "raw" text in request body.' });
  }
  if (raw.length > 8000) {
    return res.status(400).json({ error: 'Entry is too long for this prototype (max ~8000 characters).' });
  }

  try {
    const completion = await openai.chat.completions.create({
      model: 'openai/gpt-4o-mini',
      temperature: 0.4,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: [
            'You process personal voice-journal transcripts for a private journaling app used mainly by teenagers.',
            'You will receive RAW text: an unedited transcript of someone speaking or typing about their day, possibly informal, run-on, or grammatically rough.',
            '',
            'Produce exactly two outputs:',
            '',
            '1. "formatted":',
            '   - Process the entire raw verbatim and lightly correct it: fix grammar, spelling, and punctuation per standard English usage, and fix obvious transcription errors.',
            '   - This is NOT a content change. Do not add information, remove information, change the meaning, change the tone, or rewrite their voice. If the raw text is already clean, return it almost unchanged.',
            '   - Split the result into natural paragraphs of plain prose — never bullet points, never numbered lists. Paragraphs should generally run about 10 to 50 words each, but this is a loose guideline, not a hard rule: never cut a sentence short or force an awkward break just to hit a length. Separate paragraphs with a blank line (two newline characters) between them, so the spacing is visually clear.',
            '   - Keep first-person ("I").',
            '',
            '2. "summary":',
            '   - A second-person summary of what they shared, at most 100 words. Stay well under 100 if the entry is short — never pad it out.',
            '   - Rewrite first person as second person directly (e.g. "I felt really bad today" becomes "You felt really bad today"). Do NOT convert to reported/indirect speech (do not write "You said that you felt..." or "You mentioned feeling...") — keep the same direct, immediate register the person used, just swap the pronoun and verb agreement.',
            '   - Only describe feelings or emotions the person actually stated themselves in the raw text. Never infer, diagnose, or name an emotion they did not explicitly mention. If they did not say how they felt, do not guess or supply a feeling for them — describe what happened instead.',
            '   - Do not add advice, judgments, morals, or assumptions beyond what they actually said.',
            '   - Do not include a date or "Day X" heading of any kind — the app adds that separately. Start directly with the content.',
            '   - Purpose: this is read later to help the person quickly recall what happened on a given day, so prioritize the concrete events and details they mentioned, not vague vibes.',
            '',
            'Respond ONLY with a JSON object of the exact shape: {"formatted": "...", "summary": "..."}',
          ].join('\n'),
        },
        {
          role: 'user',
          content: raw,
        },
      ],
    });

    const content = completion.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('Empty response from model.');
    }

    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch (e) {
      throw new Error('Model did not return valid JSON.');
    }

    if (typeof parsed.formatted !== 'string' || typeof parsed.summary !== 'string') {
      throw new Error('Model response missing expected fields.');
    }

    // Hard backstop on the 100-word summary cap — don't just trust the prompt,
    // since the rule is a strict product requirement, not a soft preference.
    let summary = parsed.summary.trim();
    const summaryWords = summary.split(/\s+/).filter(Boolean);
    if (summaryWords.length > 100) {
      summary = summaryWords.slice(0, 100).join(' ') + '…';
    }

    res.json({ formatted: parsed.formatted.trim(), summary });
  } catch (err) {
    console.error('process-entry error:', err.message);
    res.status(502).json({ error: 'Could not process this entry right now. Please try again in a moment.' });
  }
});

/**
 * POST /find-entries
 * Used by "Help Me Reflect" when the person describes an incident rather
 * than naming an exact date. Searches over FORMATTED entries only (never raw).
 * The model's ONLY job is to pick which entry id(s), if any, match — it never
 * writes new summary text. The app always displays the entry's own pre-existing
 * Summarized Entry, never anything generated fresh by this endpoint.
 *
 * body: { query: string, entries: [{id, date, formatted}] }
 * returns: { matchedIds: string[] }
 */
app.post('/find-entries', async (req, res) => {
  const query = (req.body && req.body.query ? String(req.body.query) : '').trim();
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];

  if (!query) {
    return res.status(400).json({ error: 'Missing "query" in request body.' });
  }
  if (entries.length === 0) {
    return res.json({ matchedIds: [] });
  }
  if (entries.length > 500) {
    return res.status(400).json({ error: 'Too many entries for this prototype to search at once.' });
  }

  try {
    const completion = await openai.chat.completions.create({
      model: 'openai/gpt-4o-mini',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: [
            'You help find which journal entries match what someone is trying to recall, for a "Help Me Reflect" search feature.',
            'You will receive a QUERY describing an incident or day (possibly vague, e.g. "the day of my exam" or "when I had that fight"), and a list of journal entries, each with an id, a date, and its formatted text.',
            'Your ONLY job is to decide which entry id(s), if any, plausibly match the query — based on keyword overlap and contextual interpretation of the formatted text. You do not write summaries, descriptions, or any new text about the entries.',
            'If the query plainly names a specific date, match the entry(ies) from that date.',
            'If multiple entries genuinely match equally well, return all of their ids.',
            'If nothing plausibly matches, return an empty array — never force a weak match.',
            '',
            'Respond ONLY with a JSON object of the exact shape: {"matchedIds": ["id1", "id2", ...]}',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({ query, entries }),
        },
      ],
    });

    const content = completion.choices?.[0]?.message?.content;
    if (!content) throw new Error('Empty response from model.');

    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch (e) {
      throw new Error('Model did not return valid JSON.');
    }

    const matchedIds = Array.isArray(parsed.matchedIds) ? parsed.matchedIds.filter(id => typeof id === 'string') : [];
    // safety: only ever return ids that were actually in the candidate set sent in,
    // so a model slip-up can never reference an entry id that doesn't exist.
    const validIds = new Set(entries.map(e => e.id));
    res.json({ matchedIds: matchedIds.filter(id => validIds.has(id)) });
  } catch (err) {
    console.error('find-entries error:', err.message);
    res.status(502).json({ error: 'Could not search entries right now. Please try again in a moment.' });
  }
});

app.listen(PORT, () => {
  console.log(`Ektara backend listening on port ${PORT}`);
});
