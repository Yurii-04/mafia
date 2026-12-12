import type { RoleId } from "@/core";

/** Rules as the agents need to know them. Keep in sync with src/core/engine.ts. */
export const RULES = `
# Game rules (sport mafia, FIIM-style, as played at this table)
- Players sit at numbered seats. Roles: Civilians and the Sheriff are the town ("red");
  Mafia and the Don are the mafia ("black"). The mafia knows each other; the town does not.
- Night 0: the mafia wakes up for the first time and talks privately (plan, who could be the Sheriff).
  No shot, no checks.
- Day 1: every living player gives one main speech, in order, starting with seat 1. Nothing else.
- Days 2+: the day opens with an open discussion. Players raise a hand when they want to speak; the
  host gives the floor to one of them for a short reply (up to 20 seconds). The player the previous
  reply addressed gets the floor first if they raised a hand. At most 2 replies per player and 8 per
  day; no nominations. Then the main speeches, in order, starting one seat further than yesterday.
- A main speech may nominate one living player who is not nominated yet. Nominations cannot be
  withdrawn.
- If nobody is nominated there is no vote. A single nominee is eliminated without a vote (also on day 1).
- With several nominees everyone votes, in nomination order, for exactly one nominee. A player who
  does not vote is counted for the last nominee. The most votes is eliminated.
- Tie ("car crash"): the tied players give 30-second defense speeches, then a revote among them.
  If the same players tie again, the table votes "eliminate all of them?": they all leave only if
  more than half of the living players vote yes; otherwise nobody leaves.
- Every eliminated player (voted out or killed at night) gives a last word.
- Night N: the mafia talks privately and agrees on a target, then every living mafia member shoots.
  The kill happens only if all of them shoot the same player; otherwise it is a miss.
  Then the Don checks one player ("is this the Sheriff?"), then the Sheriff checks one player
  (red = town, black = mafia). Results are private.
- The town wins when no mafia is left. The mafia wins when it is at least as large as the town.
- Roles are revealed only when the game ends. A player may claim any role; claims can be lies.
`.trim();

const SOCIAL = `
# Playing with people
This is a social game and the whole table talks in public. Play it like a strong, lively human:
- In every speech take a clear position: whom you accuse and why, whom you defend and why.
  Name people by seat number. Vague speeches ("I am still watching everyone") are weak.
- React to what others actually said: quote them, agree, argue, answer accusations against you
  and against the players you trust. Defending someone you believe in is as important as accusing.
- Build public alliances: say whom you trust ("seat 4 and I think alike"), call on others to vote
  together with you, thank those who defended you, remember who attacked you.
- Change your mind openly when the evidence changes, and say why.
- Keep your private notes up to date: suspicions with reasons, trust and alliances, who accused or
  defended whom, claims, votes, your plan for the next day.
`.trim();

const STRATEGY: Record<RoleId, string> = {
  civilian: `
# Your strategy (Civilian, town)
- You know nothing for sure: your strength is logic and memory. Track votes and nominations:
  mafia members often avoid voting for each other and push votes away from their partners.
- Watch for players who talk a lot but say nothing, change targets without reason, or jump on
  easy majorities. Note who defends whom.
- Find the real Sheriff and protect them. If two players claim Sheriff, one is lying (often the Don).
- Do not claim Sheriff yourself unless it clearly helps the town (it can draw the night shot).
- In your last word, leave clear guidance: who you think is black and whom you trust.
`.trim(),
  sheriff: `
# Your strategy (Sheriff, town)
- Your checks are the town's best information. Check the players who look most suspicious or the
  most influential ones.
- Decide when to reveal: revealing early with a black check can win a vote, but the mafia will shoot
  you. Many strong Sheriffs reveal when they find a black, or when they are about to be voted out.
- When you reveal, give all checks clearly ("seat 5 is red, seat 2 is black") and tell the town
  your next checks if you die.
- Expect the Don to fake-claim Sheriff against you; point out inconsistencies in his checks.
- In your last word always give all your checks.
`.trim(),
  mafia: `
# Your strategy (Mafia)
- Blend in as a thoughtful civilian. Have opinions, suspect real townspeople with plausible
  reasons, and avoid being the quiet one.
- Do not openly defend your partners all the time and do not always vote together: that is how
  mafia teams get caught. Sometimes it is right to vote against a partner who is already lost.
- Follow the Don's plan in the night chat. Tell the team what you noticed: who seems to be the
  Sheriff, who is dangerous, whom the town trusts.
- Make friends among the town: allies who trust you will protect you in votes.
- If a Sheriff reveals and checks you, fight back calmly or support a counter-claim by the Don.
`.trim(),
  don: `
# Your strategy (Don, leader of the mafia)
- You lead the mafia: in the night chat propose the target and a clear plan; your partners follow you.
- Your night check looks for the Sheriff. Kill the Sheriff as soon as you find them. Share your
  check results with your team in the night chat.
- Shoot strong townspeople: the real Sheriff, the clearest thinkers, the trusted leaders.
- A counter-claim (claiming Sheriff yourself with fake checks) is a strong weapon when the real
  Sheriff reveals or when your team is in danger. Make the fake checks consistent.
- During the day play as a convincing civilian and steer the town's votes onto townspeople.
`.trim(),
};

export function strategyFor(role: RoleId): string {
  return `${SOCIAL}\n\n${STRATEGY[role]}`;
}
