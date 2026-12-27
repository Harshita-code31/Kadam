// The word कदम, drawn for Kadam. Hindi letters hang from a line along the top, and in the panel
// that line is #bar, which bends down to become the learner's path.
// Each letter is a list of strokes in the order a pen would make them, with no sharp turns inside a stroke.
const LETTERS = [
  ['M46 0V98', 'M46 50C38 27 8 26 8 50C8 75 36 74 46 51C55 27 88 26 88 52C88 65 81 73 72 79'],
  ['M153 0V11C153 21 148 25 139 25C119 25 111 39 113 53C116 72 139 77 153 67C164 58 156 45 146 50C137 56 143 67 151 76L168 97'],
  ['M203 0V56C203 70 193 76 186 70C179 63 185 53 195 54C203 55 206 59 216 59H254', 'M254 0V98'],
];

const letters = (className) =>
  LETTERS.map((strokes) => `<g class="${className}">${strokes.map((d) => `<path pathLength="1" d="${d}"/>`).join('')}</g>`).join('');

// Two copies: the plain word, and the white one written over it while Kadam works, with a drop of ink at the pen.
export const word = () => `<svg viewBox="2 0 258 104" aria-hidden="true">${letters('plain')}${letters('ink')}<circle class="drop"/></svg>`;

// Moves one pen along the line and then through every stroke. The pen follows its target like a weight on a
// soft spring, so it speeds up and slows down but never jumps, whatever the server is doing.
export function createPen(line, svg) {
  const drop = svg.querySelector('.drop');
  const groups = [...svg.querySelectorAll('.ink')].map((g) => [...g.children].map((path) => ({ path, length: path.getTotalLength() })));
  const LINE = 200; // how much of the pen's journey the line takes, in the drawing's units
  const ends = [LINE]; // where the line and each letter finish
  for (const strokes of groups) ends.push(ends.at(-1) + strokes.reduce((sum, s) => sum + s.length, 0));
  const strokes = groups.flat();
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let at = 0, speed = 0, from = 0, to = 0, since = 0, last = 0, frame = 0, finished = null;

  function draw() {
    line.style.transform = `translateX(${(Math.min(at / LINE, 1) - 1) * 100}%)`;
    line.classList.toggle('written', at >= LINE);
    let left = at - LINE;
    let tip = null;
    for (const { path, length } of strokes) {
      const drawn = Math.min(Math.max(left, 0), length);
      path.style.opacity = drawn > 0 ? 1 : 0; // a round end would show as a dot before its stroke starts
      path.style.strokeDashoffset = 1 - drawn / length;
      if (drawn > 0 && drawn < length) tip = path.getPointAtLength(drawn);
      left -= length;
    }
    drop.style.opacity = tip ? 1 : 0;
    if (!tip) return;
    drop.setAttribute('cx', tip.x);
    drop.setAttribute('cy', tip.y);
    drop.setAttribute('r', 6.4 + Math.min(speed / 130, 1) * 2.2); // the ink gathers when the pen is quick
  }

  function step(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    // Within a stage the target itself drifts on, slower and slower, so the pen is never quite at rest.
    const target = finished ? to : from + (to - from) * (1 - Math.exp(-(now - since) / 9000));
    const pull = finished ? 5 : 2.4;
    speed = Math.max(0, speed + (pull * pull * (target - at) - 2 * pull * speed) * dt);
    at = Math.min(at + speed * dt, ends.at(-1));
    if (finished && ends.at(-1) - at < 0.6) return end();
    draw();
    frame = requestAnimationFrame(step);
  }

  function end() {
    cancelAnimationFrame(frame);
    at = ends.at(-1);
    speed = 0;
    draw();
    finished?.();
    finished = null;
  }

  return {
    start() {
      cancelAnimationFrame(frame);
      at = speed = from = to = 0;
      finished = null;
      last = since = performance.now();
      draw();
      frame = requestAnimationFrame(step);
    },
    // Head for the end of part 0 (the line), 1, 2 or 3 (the letters).
    writeTo(part) {
      if (ends[part] <= to) return;
      from = Math.max(at, ends[part - 1] ?? 0);
      to = ends[part];
      since = performance.now();
      if (still.matches) {
        cancelAnimationFrame(frame);
        at = from;
        draw();
      }
    },
    // Resolves once the last stroke is done. A hidden panel gets no animation frames, so it never waits for long.
    finish() {
      if (still.matches) return end();
      to = ends.at(-1);
      return new Promise((resolve) => {
        const limit = setTimeout(end, 2600);
        finished = () => {
          clearTimeout(limit);
          resolve();
        };
      });
    },
    stop() {
      cancelAnimationFrame(frame);
    },
  };
}
