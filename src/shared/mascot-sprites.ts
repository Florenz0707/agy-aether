import type { MascotId } from './config.ts';
import type { ActivityPhase } from './effects.ts';

export const MASCOT_LABELS = {
  crab: '螃蟹',
  cat: '小猫',
  whale: '小鲸鱼',
  dragon: '白龙',
} as const satisfies Record<MascotId, string>;

export const MASCOT_STATUS = {
  idle: '待命中',
  thinking: '思考中…',
  tool_running: '工具执行中',
  waiting_approval: '等你确认～',
  streaming: '回复中…',
  completed: '搞定！',
  error: '遇到点小问题',
  sleeping: '打盹中…',
} as const satisfies Record<ActivityPhase, string>;

type Frame = readonly string[];

interface MascotAnimation {
  readonly frameMs: number;
  readonly frames: readonly Frame[];
}

export interface MascotSprite {
  readonly width: number;
  readonly height: number;
  readonly palette: Readonly<Record<string, string>>;
  readonly animations: Readonly<Record<ActivityPhase, MascotAnimation>>;
}

interface CharacterArt {
  width: number;
  palette: Readonly<Record<string, string>>;
  standing: Frame;
  blink: Readonly<Record<number, string>>;
  work: Readonly<Record<number, string>>;
}

// Original character drawings. Each glyph is one source pixel; dots remain transparent.
const art: Record<MascotId, CharacterArt> = {
  crab: {
    width: 20,
    palette: { b: '#ce354d', m: '#fa695c', h: '#ffae88', w: '#fff4cb' },
    standing: [
      '....................',
      '....................',
      '....................',
      '..#..............#..',
      '.#m#............#m#.',
      '.#hb#..........#bh#.',
      '.#mmb#........#bmm#.',
      '..#m#...#..#...#m#..',
      '...##..#w##w#..##...',
      '....###w##w#m###....',
      '.....#hmmmmmmh#.....',
      '...###mhhmmhhm###...',
      '..#b##bmmmmmmb##b#..',
      '...##..######..##...',
      '......##....##......',
      '....................',
    ],
    blink: {
      8: '...##..#h##h#..##...',
      9: '....###b##b#b###....',
    },
    work: {
      3: '................##..',
      4: '...............#mh#.',
      5: '..##..........#hm##.',
      6: '.#hm#.........#mm#..',
      7: '.#mm#...#..#...##...',
      8: '..#m#..#w##w#..#....',
    },
  },
  cat: {
    width: 16,
    palette: { b: '#7956b9', m: '#af86ed', h: '#ffc1c9', w: '#fff1e5' },
    standing: [
      '................',
      '................',
      '................',
      '................',
      '...#....#.......',
      '..#m#..#m#......',
      '..#hm##mh#......',
      '..#mmmmmm#......',
      '.#m#mmm#mm#..##.',
      '.#mhmmmhm##.#m#.',
      '..#wwhww#bm##m#.',
      '...###mmbb#mm#..',
      '....#mmbbm###...',
      '...#wm#wm#......',
      '....##.##.......',
      '................',
    ],
    blink: {
      8: '.#mmmmmmmm#..##.',
      9: '.#m##m##m##.#m#.',
    },
    work: {
      8: '.#m#mmm#mm#.....',
      9: '.#mhmmmhm##.....',
      10: '..#wwhww#bm###..',
      11: '...###mmbb#mm#..',
      12: '....#mmbbmm##...',
      13: '.###wm#wm##.....',
      14: '..##.#.##.......',
    },
  },
  whale: {
    width: 18,
    palette: { b: '#266aab', m: '#40ace1', h: '#74e4f4', w: '#cceff7', r: '#ff9ea5' },
    standing: [
      '..................',
      '..................',
      '..................',
      '......#...........',
      '.....#h#..........',
      '......#...........',
      '....#####.........',
      '...#hhmmm##...##..',
      '..#hmmmmmmb#.#hm#.',
      '.#mm#mmmmmmb#mm#..',
      '.#mmmrmmmmmmbm#...',
      '.#wwmmmmmbmmb#....',
      '..#wwwwwmbbb#.....',
      '...##wwwwb##......',
      '.....#####........',
      '..................',
    ],
    blink: {
      9: '.#mmmmmmmmmb#mm#..',
      10: '.#m##rmmmmmmbm#...',
    },
    work: {
      3: '....#...#.........',
      4: '...#h#.#h#........',
      5: '....##h##.........',
      7: '...#hhmmm##.......',
      8: '..#hmmmmmmb#...#..',
      9: '.#mm#mmmmmmb#.#h#.',
      10: '.#mmmrmmmmmm##m#..',
      11: '.#wwmmmmmbmmbm#...',
    },
  },
  dragon: {
    width: 20,
    palette: { b: '#695fb0', m: '#c5c3ed', h: '#61d5cc', w: '#fff5dc' },
    standing: [
      '....................',
      '....................',
      '....................',
      '.....#.#............',
      '....#w#w#....#......',
      '...#wwww#...#b#.....',
      '..#wwwwww#.#bm#.....',
      '..#w#w#ww##bmm#.....',
      '.#wwwwhww#bb#.#.....',
      '.#mmmwww##mm#....##.',
      '..######wmmb#...#w#.',
      '.....#wwmmmb####m#..',
      '....#w#wwmwmwwmm#...',
      '.....#wm#ww#####....',
      '......##.###........',
      '....................',
    ],
    blink: {
      7: '..#wwwwww##bmm#.....',
      8: '.#w##hwww#bb#.#.....',
    },
    work: {
      4: '....#w#w#...........',
      5: '...#wwww#.....##....',
      6: '..#wwwwww#..##m#....',
      7: '..#w#w#ww###bmb#....',
      8: '.#wwwwhww#bmmb#.....',
      9: '.#mmmwww##bb##......',
    },
  },
};

const badges = {
  thought: ['.#.', '#g#', '.#.'],
  thoughtMore: ['...#.', '.##g#', '#g##.', '.#...'],
  tool: ['.#.', '#^#', '.#.'],
  approval: ['#####', '#+#+#', '#+#+#', '#+++#', '#+#+#', '#####'],
  approvalBright: ['#####', '#^#^#', '#^#^#', '#^^^#', '#^#^#', '#####'],
  stream: ['.#...', '#g#..', '.#.#.', '..#g#', '...#.'],
  streamMore: ['...#.', '..#g#', '.#.#.', '#g#..', '.#...'],
  confetti: ['.^.#.', '#.#+#', '.#.#.'],
  confettiMore: ['#...^', '...#.', '.^..#'],
  error: ['.##.', '#pp#', '.##.', '.#..', '....'],
  errorMore: ['..#.', '.#p#', '#p#.', '.#..', '#...'],
  sleepy: ['ssss', '..s.', '.s..', 'ssss'],
  sleepyMore: ['sssss', '...s.', '..s..', '.s...', 'sssss'],
} satisfies Record<string, Frame>;

type Pose = {
  body?: 'blink' | 'work';
  x?: number;
  y?: number;
  badge?: keyof typeof badges;
};

const height = 16;
const badgePalette = {
  '#': '#242134',
  '+': '#e3a13d',
  '^': '#ffdd76',
  g: '#68dbb7',
  p: '#ff789d',
  s: '#699add',
};

function paintFrame(character: CharacterArt, { body, x = 0, y = 0, badge }: Pose): Frame {
  const pixels = Array.from({ length: height }, () => Array<string>(character.width).fill('.'));

  function paint(row: string, left: number, top: number) {
    const target = pixels[top];
    if (!target) return;
    for (let index = 0; index < row.length; index++) {
      const column = left + index;
      const pixel = row.charAt(index);
      if (column >= 0 && column < character.width && pixel !== '.') target[column] = pixel;
    }
  }

  character.standing.forEach((row, index) => {
    paint((body && character[body][index]) ?? row, x, y + index);
  });
  if (badge) {
    for (const [index, row] of badges[badge].entries()) {
      paint(row, character.width - row.length - 1, index);
    }
  }
  return pixels.map((row) => row.join(''));
}

function sprite(character: CharacterArt): MascotSprite {
  function animation(frameMs: number, frames: Pose[]): MascotAnimation {
    return { frameMs, frames: frames.map((pose) => paintFrame(character, pose)) };
  }

  return {
    width: character.width,
    height,
    palette: { ...badgePalette, ...character.palette },
    animations: {
      idle: animation(700, [{}, { y: 1 }, {}, { body: 'blink' }]),
      thinking: animation(360, [{ badge: 'thought' }, { badge: 'thoughtMore', body: 'blink' }]),
      tool_running: animation(240, [
        { body: 'work', badge: 'tool' },
        { body: 'work', x: -1 },
        { x: 1 },
      ]),
      waiting_approval: animation(360, [{ badge: 'approval' }, { y: 1, badge: 'approvalBright' }]),
      streaming: animation(280, [
        { badge: 'stream', body: 'work' },
        { badge: 'streamMore', y: -1 },
      ]),
      completed: animation(260, [
        { badge: 'confetti' },
        { badge: 'confettiMore', y: -2 },
        { y: -1 },
      ]),
      error: animation(240, [
        { badge: 'error', x: -1 },
        { badge: 'errorMore', x: 1 },
        { body: 'blink' },
      ]),
      sleeping: animation(1_200, [
        { body: 'blink', y: 1, badge: 'sleepy' },
        { body: 'blink', y: 1, badge: 'sleepyMore' },
      ]),
    },
  };
}

const sprites = {
  crab: sprite(art.crab),
  cat: sprite(art.cat),
  whale: sprite(art.whale),
  dragon: sprite(art.dragon),
};

export function getMascotSprite(id: MascotId): MascotSprite {
  return sprites[id];
}
