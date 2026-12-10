# Narration clips (provisional: Viper records, Chloe wires)

**Workflow:** drop your raw clips in `audio-src/narration/<id>.mp3`, then run `npm run audio`. It trims dead air, matches every clip to -20 LUFS, and writes the game-ready files to `public/audio/narration/` (that folder is what gets deployed; don't edit it by hand). `npm run audio -- --target -18` changes the level; `npm run audio -- player_3` does one clip.

Status: `player_1`..`player_4` are in (copied from Brummy, same voice), trimmed and levelled.

Files are loaded as `<id>.mp3`. Narration is stitched: **[player/team] + [predicate] (+ [suit])**.
No "you" clip (everyone is "Player N"); your own turn is the synthesized ding. Trim silence tight; the code adds the gap.

## Subjects
`player_1` `player_2` `player_3` `player_4` · `team_1` `team_2`

## Suits (appended after "has called")
`spades` `hearts` `diamonds` `clubs`

## Predicates after a player
| id | Reads as |
|---|---|
| `is_dealing` | Player 2 **is dealing** |
| `has_passed` | Player 3 **has passed** |
| `has_ordered_it_up` | Player 4 **has ordered it up** |
| `has_called` | Player 1 **has called** + suit |
| `is_going_alone` | Player 1 **is going alone** |
| `is_stuck` | Player 3 **is stuck** (stick the dealer: dealer must call) |
| `is_sitting_out` | Player 1 **is sitting out** (partner went alone) |

## Standalone lines
| id | Reads as |
|---|---|
| `everyone_passed` | Everyone passed. Redeal. |
| `trump_is_broken` | Trump has been broken. |

## After a team (scored hands read by points, not by hand type)
| id | Reads as | Status |
|---|---|---|
| `takes_the_point` | Team 1 **takes the point** (1 point: a normal hand, or a euchre with the 2-point rule off) | in |
| `takes_two_points` | Team 2 **takes two points** (a march, or a euchre) | in |
| `takes_four_points` | Team 1 **takes four points** (a lone sweep) | in |
| `is_in_the_barn` | Team 2 **is in the barn** (one point from winning) | needed |
| `wins_the_game` | Team 1 **wins the game** | needed |

In: `player_1`..`player_4`, `team_1`, `team_2`, `takes_the_point`, `takes_two_points`, `takes_four_points` (9 clips).
Still to record: the 4 suits, the 7 player predicates, 2 standalone lines, `is_in_the_barn`, `wins_the_game` (15 clips).
(If a lone sweep ever scores 2 because the 4-point rule is off, it just reads "takes two points".)

Total: 24 clips originally planned; 9 are in.
Later maybe: score numbers, "wins the trick", game-start line. Not needed for v1.
