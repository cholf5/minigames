/**
 * Original Sokoban level set, ordered from easy to hard.
 * Every level is validated and solved by `engine.test.ts` (the solver confirms solvability
 * and that `par` equals the optimal number of player steps).
 *
 * Legend: `#` wall, ` ` floor, `.` target, `$` box, `*` box on target, `@` player, `+` player on target.
 */
export interface SokobanLevelDefinition {
  id: string;
  name: string;
  map: string;
  /** Optimal number of player steps (walking + pushing), verified by the solver test. */
  par: number;
}

export const SOKOBAN_LEVELS: readonly SokobanLevelDefinition[] = [
  {
    id: 'level-1',
    name: '轻轻一推',
    par: 2,
    map: `#######
#     #
#  .  #
#  $  #
# @   #
#######`,
  },
  {
    id: 'level-2',
    name: '并排入库',
    par: 6,
    map: `#########
#       #
#  . .  #
#  $ $  #
#   @   #
#       #
#########`,
  },
  {
    id: 'level-3',
    name: '四向开花',
    par: 7,
    map: `#########
#   .   #
#   $   #
# .$@$. #
#   $   #
#   .   #
#########`,
  },
  {
    id: 'level-4',
    name: '绕过立柱',
    par: 10,
    map: `#########
#       #
#  .    #
#  # #  #
#  $    #
#  @    #
#########`,
  },
  {
    id: 'level-5',
    name: '左右逢源',
    par: 14,
    map: `#######
#     #
#  .  #
# $@$ #
#  .  #
#     #
#######`,
  },
  {
    id: 'level-6',
    name: '暗门交错',
    par: 14,
    map: `########
#  .   #
#  $#  #
# @ $  #
#   #. #
#      #
########`,
  },
  {
    id: 'level-7',
    name: '三点归位',
    par: 16,
    map: `#########
#       #
# . $ . #
#   #   #
# $ @ $ #
#   .   #
#########`,
  },
  {
    id: 'level-8',
    name: '四角归仓',
    par: 19,
    map: `#########
# .   . #
#   $   #
# $ @ $ #
#   $   #
# .   . #
#########`,
  },
  {
    id: 'level-9',
    name: '仓库穿行',
    par: 19,
    map: `#########
#       #
#  ###  #
# .$ $  #
#  @ .  #
#   $ . #
#       #
#########`,
  },
  {
    id: 'level-10',
    name: '隔间调度',
    par: 22,
    map: `########
#  #   #
# .# . #
# $  $ #
#  @   #
# $# . #
#  #   #
########`,
  },
  {
    id: 'level-11',
    name: '错位车厢',
    par: 29,
    map: `#########
#   .   #
# # # # #
# . $ . #
# $ # $ #
#   @   #
#  $ .  #
#########`,
  },
  {
    id: 'level-12',
    name: '终章回廊',
    par: 38,
    map: `#########
# .   . #
#  #$#  #
#  $ $  #
#  #@#  #
#   $   #
# .   . #
#########`,
  },
];

export const SOKOBAN_LEVEL_IDS: readonly string[] = SOKOBAN_LEVELS.map((level) => level.id);

export function getSokobanLevel(id: string): SokobanLevelDefinition | undefined {
  return SOKOBAN_LEVELS.find((level) => level.id === id);
}
