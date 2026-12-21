import type { BuiltinMascotId } from './config.ts';
import type { ActivityPhase } from './effects.ts';

export const MASCOT_LABELS = {
  crab: '螃蟹',
  cat: '小猫',
  whale: '小鲸鱼',
  dragon: '白龙',
  dog: '柴犬',
  fox: '赤狐',
  duck: '橡皮鸭',
  cockatiel: '鸡尾鹦鹉',
  slime: '绿史莱姆',
  bot: '像素机器人',
  turtle: '小乌龟',
  bunny: '垂耳兔',
} as const satisfies Record<BuiltinMascotId, string>;

type Frame = readonly string[];

interface MascotAnimation {
  readonly frameMs: number;
  readonly frames: readonly Frame[];
}

export interface MascotSprite {
  readonly facing: 1 | -1;
  readonly width: number;
  readonly height: number;
  readonly palette: Readonly<Record<string, string>>;
  readonly animations: Readonly<Record<ActivityPhase | 'walk', MascotAnimation>>;
}

interface CharacterArt {
  facing: 1 | -1;
  width: number;
  palette: Readonly<Record<string, string>>;
  standing: Frame;
  blink: Readonly<Record<number, string>>;
  work: Readonly<Record<number, string>>;
}

// Original character drawings. Each glyph is one source pixel; dots remain transparent.
const art: Record<BuiltinMascotId, CharacterArt> = {
  crab: {
    facing: 1,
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
    facing: -1,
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
    facing: -1,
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
    facing: -1,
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
  dog: {
    facing: -1,
    width: 17,
    palette: { b: '#ac633c', m: '#e9a052', h: '#fbbb65', w: '#fff0cc' },
    standing: [
      '.................',
      '.................',
      '.................',
      '.................',
      '...#....#........',
      '..#h#..#h#.......',
      '..#wm##mw#....##.',
      '..#mmmmmm#...#h#.',
      '.#hm#mm#m#..#hm#.',
      '.#hmwwwww###mm#..',
      '..#ww#ww#bbm##...',
      '...##wwmmbbb#....',
      '....#wmmmmmb#....',
      '....#w##mbmb#....',
      '....##..##.##....',
      '.................',
    ],
    blink: { 8: '.#hmmmmmm#..#hm#.', 10: '..#wwmww#bbm##...' },
    work: { 14: '.....##..##.##...' },
  },
  fox: {
    facing: -1,
    width: 19,
    palette: { b: '#a9443f', m: '#dc663a', h: '#ffac54', w: '#ffe9cb' },
    standing: [
      '...................',
      '...................',
      '...................',
      '..#......#.........',
      '..##....##.........',
      '..#w#..#w#.........',
      '..#hm##mh#....###..',
      '..#mmmmmm#...#www#.',
      '.#w#mmmm#w#.#wwhm#.',
      '..#wwmmww#.#mhmmb#.',
      '...##w###.#hmmmb#..',
      '....#wwb###mmb##...',
      '....#wmmbmm##......',
      '...#b###b#.........',
      '....#...##.........',
      '...................',
    ],
    blink: { 8: '.#wmmmmmmw#.#wwhm#.' },
    work: { 14: '.....#...##........' },
  },
  duck: {
    facing: -1,
    width: 17,
    palette: { b: '#ed9d32', m: '#ffd252', h: '#fff187', w: '#ec763d' },
    standing: [
      '.................',
      '.................',
      '.................',
      '.....####........',
      '....#hhmm#.......',
      '...#hmm#mm#......',
      '..##mmmmmm#......',
      '.#ww#mmmmm#......',
      '..###mmmmm#...#..',
      '....#mmmmmm###m#.',
      '....#mmmmmmmmmh#.',
      '...#mh###mmmmmb#.',
      '...#mhmmm#mmmb#..',
      '....#bbbbbbb##...',
      '.....#######.....',
      '.................',
    ],
    blink: { 5: '...#hmmmmm#......', 7: '.#wwmmmmmm#......' },
    work: { 14: '......#######....' },
  },
  cockatiel: {
    facing: -1,
    width: 16,
    palette: { b: '#748099', m: '#acb7cb', h: '#ffe289', w: '#ff875c' },
    standing: [
      '................',
      '........#.......',
      '.......#h#......',
      '....#.#h#.......',
      '.....####.......',
      '....#hhhm#......',
      '...#hh#hhm#.....',
      '....#hwhmh#.....',
      '....##hhhm#.....',
      '.....#mmmmm#....',
      '....#mbwwwb#....',
      '....#mbmmbb##...',
      '.....#bbmmbmb#..',
      '......####bbb#..',
      '......#h#..##...',
      '................',
    ],
    blink: { 6: '...#hhmhhm#.....' },
    work: { 14: '.......#h#..##..' },
  },
  slime: {
    facing: 1,
    width: 17,
    palette: { b: '#4caa82', m: '#73d295', h: '#c7f5af', w: '#ffe7b1' },
    standing: [
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.....######......',
      '...##hhhhhm##....',
      '..#hmmmmmmmmm#...',
      '..#h#mmmmm#mm#...',
      '.#hmmmmmwmmmm#...',
      '.#mm#wmmmw#mmm#..',
      '.#mmmmmmmmmmmm#..',
      '..#bmmmmbmmbb#...',
      '...##########....',
      '.................',
    ],
    blink: { 9: '..#hmmmmmmmmm#...' },
    work: { 14: '....##########...' },
  },
  bot: {
    facing: 1,
    width: 16,
    palette: { b: '#566490', m: '#91a7cc', h: '#cbd8f1', w: '#6ce5d9' },
    standing: [
      '........##......',
      '.......#ww#.....',
      '........##......',
      '........#.......',
      '....########....',
      '...#hhhhmmmb#...',
      '..##b######b##..',
      '..#m#ww#ww#m#...',
      '..##b######b##..',
      '...#mmmhmmmb#...',
      '....########....',
      '......#bb#......',
      '....##wwww##....',
      '...#mm####bm#...',
      '....##....##....',
      '................',
    ],
    blink: { 7: '..#mmwwmwwmm#...' },
    work: { 14: '.....##....##...' },
  },
  turtle: {
    facing: 1,
    width: 20,
    palette: { b: '#557f70', m: '#9aba69', h: '#d5d98d', w: '#7bb7a1' },
    standing: [
      '....................',
      '....................',
      '....................',
      '....................',
      '....................',
      '......#####.........',
      '....##hmbmh##.......',
      '...#hmbmhmbmm#......',
      '..#hmhmmbhmbmb#..##.',
      '..#mbmhmbmmmbb#.#ww#',
      '.#bmmmmmbmmbbb##w#w#',
      '..###########mmwww#.',
      '...#w##wwww######...',
      '...#w#..#w#.........',
      '....#....#..........',
      '....................',
    ],
    blink: { 10: '.#bmmmmmbmmbbb##wmw#' },
    work: { 14: '.....#....#.........' },
  },
  bunny: {
    facing: 1,
    width: 16,
    palette: { b: '#937089', m: '#d1aabc', h: '#f2cede', w: '#fff1dd' },
    standing: [
      '................',
      '................',
      '......####......',
      '...###hhhh##....',
      '..#mm#hhhhhb#...',
      '.#mb#hhhhhh#b#..',
      '.#mb#h#hh#h#bb#.',
      '.#bb#hhhhhh#mb#.',
      '..##hwwmwwh#b#..',
      '...##wwwww##....',
      '....#hmmmhm#....',
      '...#hmmmmmm#....',
      '..#ww#mmmmm#....',
      '..##ww#bmm#.....',
      '....#######.....',
      '................',
    ],
    blink: { 4: '..#mmmhhhhhb#...', 6: '.#mb#hmhhmh#bb#.', 7: '.#bb#hhhhhhmmb#.' },
    work: { 14: '.....#######....' },
  },
};

const badges = {
  typing: ['.gg.', 'g..g', '.gg.', 'g...'],
  typingBeat: ['.gg.', 'gggg', '.gg.', 'g...'],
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
  sleepy: ['....ssss', '......s.', 'sss..s..', '.s..ssss', 'sss.....'],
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
    facing: character.facing,
    width: character.width,
    height,
    palette: { ...badgePalette, ...character.palette },
    animations: {
      walk: animation(145, [{}, { body: 'work', y: -1 }, {}, { body: 'work', x: -1 }]),
      idle: animation(700, [{}, { y: 1 }, {}, { body: 'blink' }]),
      typing: animation(320, [
        { badge: 'typing' },
        { y: 1, badge: 'typingBeat' },
        { badge: 'typing' },
        { body: 'blink', badge: 'typing' },
      ]),
      resting: animation(720, [{ body: 'work', y: -1 }, { x: -1 }, { body: 'blink', y: 1 }, {}]),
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
        { body: 'blink', x: -1, y: 1, badge: 'sleepy' },
      ]),
    },
  };
}

const sprites: Record<BuiltinMascotId, MascotSprite> = {
  crab: sprite(art.crab),
  cat: sprite(art.cat),
  whale: sprite(art.whale),
  dragon: sprite(art.dragon),
  dog: sprite(art.dog),
  fox: sprite(art.fox),
  duck: sprite(art.duck),
  cockatiel: sprite(art.cockatiel),
  slime: sprite(art.slime),
  bot: sprite(art.bot),
  turtle: sprite(art.turtle),
  bunny: sprite(art.bunny),
};

export function getMascotSprite(id: string): MascotSprite {
  return Object.hasOwn(sprites, id) ? sprites[id as BuiltinMascotId] : sprites.crab;
}
