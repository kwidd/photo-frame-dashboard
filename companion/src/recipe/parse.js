// Parses a meal planner recipe description (plain text) into a structure the cooking views render.
// Never throws. `raw` is always the input; a description that lacks INGREDIENTS or STEPS is not ok.

const EATER = /^([A-Z]{3,}):\s*(.*)$/s;
const NUM = '(\\d+(?:\\.\\d+)?)';

function emptyRecipe(raw) {
  return {
    ok: false, title: null, meta: null, timing: null, makes: null, usesLeftoversFrom: null,
    summary: null, ingredients: [], steps: [], variants: [], closingNotes: [], raw, problems: [],
  };
}

function parseMeta(line) {
  const m = line.match(new RegExp(
    `^(.+?)\\s·\\s${NUM}\\s*kcal\\s·\\s${NUM}\\s*g protein\\s·\\s${NUM}\\s*g fat\\s·\\s${NUM}\\s*g carbs\\s*$`));
  if (!m) return null;
  return { cuisine: m[1].trim(), kcal: Number(m[2]), protein: Number(m[3]), fat: Number(m[4]), carbs: Number(m[5]) };
}

function parseTiming(line) {
  const m = line.match(/^Active\s+(\d+)\s*min\s·\sTotal\s+(\d+)\s*min\s*$/);
  return m ? { activeMin: Number(m[1]), totalMin: Number(m[2]) } : null;
}

function parseIngredient(line) {
  const text = line.replace(/^[•\-*]\s*/, '').trim();
  const i = text.indexOf('—');
  if (i === -1) return { name: text, qty: null };
  return { name: text.slice(0, i).trim(), qty: text.slice(i + 1).trim() || null };
}

// A step sentence is a per-eater note when it begins with an eater keyword the recipe itself
// declared in its variant paragraphs: case-insensitive, optional plural, optional extra words
// before the colon ("Small portions: ...").
function noteMatcher(keywords) {
  if (!keywords.length) return null;
  const alt = keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`^(${alt})s?\\b[^:.!?]*:\\s*(.+)$`, 'is');
}

function parseStep(n, text, matcher) {
  const eaterNotes = [];
  const kept = [];
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    const m = matcher && sentence.match(matcher);
    if (m) eaterNotes.push({ eater: m[1].toUpperCase(), text: m[2].trim() });
    else kept.push(sentence);
  }
  return { n, text: kept.join(' ').trim(), eaterNotes };
}

// Lines of a block that runs from just after its heading to the other heading (if it comes
// later) or the end of input. Blank lines inside the block are tolerated.
function blockUntil(lines, start, otherHeading) {
  const end = otherHeading > start ? otherHeading : lines.length;
  return lines.slice(start + 1, end).filter((l) => l.trim() !== '');
}

export function parseRecipe(description) {
  const raw = typeof description === 'string' ? description : '';
  const r = emptyRecipe(raw);
  try {
    const lines = raw.replace(/\r\n?/g, '\n').split('\n');
    const iIng = lines.findIndex((l) => l.trim() === 'INGREDIENTS');
    const iSteps = lines.findIndex((l) => l.trim() === 'STEPS');

    // Header: everything before the first blank line.
    const headerEnd = lines.findIndex((l) => l.trim() === '');
    const header = (headerEnd === -1 ? lines : lines.slice(0, headerEnd)).filter((l) => l.trim() !== '');
    const first = header.length ? header[0].trim() : '';
    if (first && !/^(INGREDIENTS|STEPS)$/.test(first) && !/^https?:\/\//i.test(first)) r.title = first;
    else r.problems.push('no title line');
    for (const line of header.slice(1)) {
      const t = line.trim();
      if (t.startsWith('Makes:')) r.makes = t.slice('Makes:'.length).trim();
      else if (t.startsWith('Uses leftovers from:')) r.usesLeftoversFrom = t.slice('Uses leftovers from:'.length).trim();
      else r.meta = r.meta || parseMeta(t);
      r.timing = r.timing || parseTiming(t);
    }

    // Summary: prose between the header and the INGREDIENTS heading.
    if (iIng !== -1 && headerEnd !== -1 && headerEnd < iIng) {
      const prose = lines.slice(headerEnd, iIng).map((l) => l.trim()).filter(Boolean).join(' ');
      r.summary = prose || null;
    }

    if (iIng === -1) r.problems.push('no INGREDIENTS block');
    else r.ingredients = blockUntil(lines, iIng, iSteps).map(parseIngredient);
    if (iSteps === -1) r.problems.push('no STEPS block');

    if (iSteps !== -1) {
      let current = null;
      let sawBlank = false;
      let tailStart = lines.length;
      const items = [];
      // Numbered steps may be separated by blank lines. A non-numbered line after a blank line
      // ends the block (the variant paragraphs follow); without a blank it continues the step.
      for (let i = iSteps + 1; i < lines.length; i++) {
        const line = lines[i];
        if (line.trim() === '') { sawBlank = true; continue; }
        const m = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
        if (m) { current = { n: items.length + 1, text: m[2].trim() }; items.push(current); sawBlank = false; }
        else if (current && !sawBlank) current.text += ` ${line.trim()}`;
        else { tailStart = i; break; }
      }
      if (!items.length) r.problems.push('STEPS block has no numbered steps');

      // The tail: everything after the last step. Nothing here may be dropped -- a closing note
      // about textures or allergens is the worst thing this app could lose -- so every line is
      // classified. An eater keyword and a colon opens a variant paragraph; a following non-blank
      // line continues it (a blank line closes it); anything else is a closing note the reading
      // view renders. Closing notes are also reported, because the format does not describe them
      // and the planner may have drifted.
      // A hard-wrapped paragraph breaks mid-sentence, so a line continues the open paragraph only
      // while that paragraph's last sentence is unfinished. A line after a finished sentence is a
      // new thought, which is how "(Check textures and allergens before serving.)" stays a closing
      // note instead of being swallowed by the variant above it.
      const notes = [];
      let para = null;
      // A trailing bracket or quote may follow the full stop: "(... before serving.)".
      const open = (p) => p !== null && !/[.!?:][)\]"'\u2019\u201d]?$/.test(p.text);
      for (const line of lines.slice(tailStart)) {
        const t = line.trim();
        if (t === '') { para = null; continue; }
        const m = t.match(EATER);
        if (m) { para = { eater: m[1], text: m[2].trim() }; r.variants.push(para); continue; }
        if (open(para)) { para.text = `${para.text} ${t}`.trim(); continue; }
        para = { text: t };
        notes.push(para);
      }
      r.closingNotes = notes.map((n) => n.text);
      if (r.closingNotes.length) {
        const n = r.closingNotes.length;
        r.problems.push(`${n} line${n === 1 ? '' : 's'} after the steps matched no part of the format and are shown as closing notes`);
      }
      const matcher = noteMatcher([...new Set(r.variants.map((v) => v.eater))]);
      r.steps = items.map((s) => parseStep(s.n, s.text, matcher));
    }

    // Reported whatever else went wrong: an empty block is why the cooking view is unavailable, and
    // suppressing it behind another problem is how the one problem that explains the screen goes
    // missing.
    if (iIng !== -1 && iSteps !== -1 && (!r.ingredients.length || !r.steps.length)) {
      r.problems.push('empty INGREDIENTS or STEPS block');
    }
    if (!r.meta) r.problems.push('no nutrition line');
    r.ok = r.ingredients.length > 0 && r.steps.length > 0;
  } catch (err) {
    r.ok = false;
    r.problems.push(`parse error: ${err.message}`);
  }
  return r;
}
