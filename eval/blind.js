// Blind comparison: this project's pick vs YouTube's own top result for the same search.
//   npm run blind:make    builds eval/out/sheet.csv (fill in) and key.json (do not open)
//   npm run blind:score   compares the two after you have filled in the sheet
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
export const CHECKS = ['answers_question', 'right_level', 'explains_new_terms', 'shows_example', 'still_current', 'not_mostly_selling'];
const GOALS = [
  { goal: 'Become an AI product manager', language: 'English', level: 'Beginner', known: '' },
  { goal: 'Learn to clip long videos into short ones', language: 'English', level: 'Beginner', known: '' },
];

export function makePairs(steps, random = Math.random) {
  return steps
    .filter((s) => s.youtubeTopResult && s.youtubeTopResult.id !== s.video.id)
    .map((s) => {
      const pair = [{ who: 'ours', video: s.video }, { who: 'youtube', video: s.youtubeTopResult }];
      if (random() < 0.5) pair.reverse();
      return { question: s.question, a: pair[0], b: pair[1] };
    });
}

export function scoreRows(rows, key) {
  const totals = { ours: [0, 0], youtube: [0, 0] };
  const wins = { ours: 0, youtube: 0, tie: 0 };
  const byPair = new Map();
  for (const row of rows) {
    const answers = CHECKS.map((c) => row[c].trim().toLowerCase());
    if (answers.some((a) => a !== 'y' && a !== 'n')) continue; // only fully scored rows count
    const yes = answers.filter((a) => a === 'y').length;
    const who = key[row.id];
    totals[who][0] += yes;
    totals[who][1] += CHECKS.length;
    const pair = row.id.slice(0, -1);
    byPair.set(pair, { ...byPair.get(pair), [who]: yes });
  }
  let pairs = 0;
  for (const p of byPair.values()) {
    if (p.ours == null || p.youtube == null) continue;
    pairs++;
    wins[p.ours > p.youtube ? 'ours' : p.ours < p.youtube ? 'youtube' : 'tie']++;
  }
  const rate = ([yes, all]) => (all ? Math.round((100 * yes) / all) : null);
  return { pairs, ours: rate(totals.ours), youtube: rate(totals.youtube), wins };
}

const quote = (v) => `"${String(v).replaceAll('"', '""')}"`;
export function parseCsv(text) {
  const rows = [];
  let row = [''];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (row[row.length - 1] += '"'), i++;
      else if (c === '"') quoted = false;
      else row[row.length - 1] += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') row.push('');
    else if (c === '\n') rows.push(row), (row = ['']);
    else if (c !== '\r') row[row.length - 1] += c;
  }
  if (row.length > 1) rows.push(row);
  const [head, ...body] = rows;
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

async function make() {
  const sheet = path.join(out, 'sheet.csv');
  if (await access(sheet).then(() => true, () => false)) throw new Error('eval/out/sheet.csv already exists. Move or delete it first, so your scores are not lost.');
  const [{ buildPath }, { getServices }] = await Promise.all([import('../server/pipeline.js'), import('../server/services.js')]);
  const services = { ...(await getServices()), onProgress: console.log };
  const steps = [];
  for (const goal of GOALS) steps.push(...(await buildPath(goal, services)).steps);
  const pairs = makePairs(steps).slice(0, 10);
  const key = {};
  const lines = [['id', 'question', 'link', ...CHECKS].join(',')];
  pairs.forEach((pair, i) => {
    for (const side of ['a', 'b']) {
      const id = `${i + 1}${side}`;
      key[id] = pair[side].who;
      lines.push([id, quote(pair.question), pair[side].video.url, ...CHECKS.map(() => '')].join(','));
    }
  });
  await mkdir(out, { recursive: true });
  await writeFile(sheet, `${lines.join('\n')}\n`);
  await writeFile(path.join(out, 'key.json'), JSON.stringify(key));
  console.log(`${pairs.length} pairs ready in eval/out/sheet.csv. Answer y or n in every column.`);
}

async function report() {
  const rows = parseCsv(await readFile(path.join(out, 'sheet.csv'), 'utf8'));
  const result = scoreRows(rows, JSON.parse(await readFile(path.join(out, 'key.json'), 'utf8')));
  if (!result.pairs) return console.log('No fully scored pairs yet. Answer y or n in every column.');
  console.log(`${result.pairs} scored pairs, one rater\nThis project: ${result.ours}% of checks passed\nYouTube top result: ${result.youtube}%\nWins: ${result.wins.ours}, losses: ${result.wins.youtube}, ties: ${result.wins.tie}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = { make, score: report }[process.argv[2]];
  if (!command) throw new Error('Use "make" or "score".');
  await command().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
