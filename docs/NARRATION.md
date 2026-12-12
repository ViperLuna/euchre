# Narration clips (provisional: Viper records, Chloe wires)

**Workflow:** drop your raw clips in `audio-src/narration/<id>.mp3`, then run `npm run audio`. It trims dead air, matches every clip to -20 LUFS, and writes the game-ready files to `public/audio/narration/` (that folder is what gets deployed; don't edit it by hand). `npm run audio -- --target -18` changes the level; `npm run audio -- player_3` does one clip.

Everything in `audio-src/` is processed the same way (trimmed, levelled to -20 LUFS).

Files are loaded as `<id>.mp3`. Narration is stitched: **[player/team] + [predicate] (+ [suit])**.
No "you" clip (everyone is "Player N"); your own turn is the synthesized ding. Trim silence tight; the code adds the gap.

## Subjects
`player_1` `player_2` `player_3` `player_4` · `team_1` `team_2`

## Trump announcements (their own sentence, after an order-up or a call)
`spades_are_trump` `hearts_are_trump` `diamonds_are_trump` `clubs_are_trump` (all in)
Reads: "Player 3 ordered it up." (pause) "Hearts are trump."  /  "Player 3 has called." (pause) "Hearts are trump."
(then, for a lone call: (pause) "Player 3 is going alone.")

## Predicates after a player
| id | Reads as |
|---|---|
| `is_dealing` | Player 2 **is dealing** (in; copied from Brummy, same voice) |
| ~~`has_passed`~~ | Retired: too redundant. Passing now plays a synthesized falling two-note cue (`passSound()` in sounds.ts). Clip file kept but unused. |
| `ordered_it_up` | Player 4 **ordered it up** (in) |
| `has_called` | Player 1 **has called** (round 2; followed by the trump sentence) (in) |
| `is_going_alone` | Player 1 **is going alone** (in) |
| `must_call_trump` | Player 3 **must call trump** (stick the dealer: everyone passed, so the dealer is forced) (in) |
| `is_sitting_out` | Player 1 **is sitting out** (partner went alone) (in) |

## Standalone lines
| id | Reads as |
|---|---|
| `everyone_passed` (in) | Everyone passed. (then "Player N is dealing." follows on its own; only plays with stick-the-dealer off) |
| `trump_has_been_broken` | Trump has been broken. |

## After a team (scored hands read by what they took)
| id | Reads as | Used when | Status |
|---|---|---|---|
| `takes_the_point` | Team 1 **takes the point** | 1 point (normal hand; euchre with the 2-point rule off) | in |
| `has_been_euchred` | Team 1 **has been euchred** | the makers were set; followed (after a pause) by "Team 2 takes two points" | in |
| `takes_two_points` | Team 2 **takes two points** | euchre (2 points) | in |
| `takes_all_five_tricks` | Team 1 **takes all five tricks** | a march; followed (after a pause) by "Team 1 takes two points / four points" | in |
| `takes_four_points` | Team 2 **takes four points** | the points line after a lone sweep worth 4 | in |
| `is_in_the_barn` | Team 2 **is in the barn** | the FIRST team to reach one point from winning | in |
| `has_joined_the_barn` | Team 1 **has joined the barn** | the SECOND team arriving while the other is already in the barn | in |
| `has_won_the_game` | Team 1 **has won the game** | game over | in |

Hand results are one or two sentences: WHAT happened, then the POINTS it earned (normal hand = just "takes the point").

Sentences play only when every clip in them exists (a clip marked optional in code, like the suit after "has called", is skipped if missing), so missing predicates keep things silent instead of saying a bare "Player 3".
A lone call is extra sentences: "Player 3 ordered it up." (pause) "Hearts are trump." (pause) "Player 3 is going alone." (`is_going_alone` goes with Player N.)

## Status: 29 of 29 clips are in (27 for v1 + the two house-rule clips) (narration complete for v1)
In: `player_1`..`player_4`, `team_1`, `team_2`, `is_dealing`, `ordered_it_up`, `has_called`, `is_going_alone`, `everyone_passed`, `must_call_trump`, `has_passed`, `is_sitting_out`, `trump_has_been_broken`,
`spades_are_trump` `hearts_are_trump` `diamonds_are_trump` `clubs_are_trump`, `takes_the_point`, `takes_two_points`, `takes_all_five_tricks`,
`takes_four_points`, `has_been_euchred`, `is_in_the_barn`, `has_joined_the_barn`, `has_won_the_game`.

Still to record: nothing.
House-rule clips (recorded, in): `has_a_farmers_hand` "Player N has a Farmer's hand", `has_called_ace_no_face` "Player N has called ace, no face". Played when a hand is turned up for a redeal.
Later maybe: score numbers, "wins the trick", game-start line. Not needed for v1.
