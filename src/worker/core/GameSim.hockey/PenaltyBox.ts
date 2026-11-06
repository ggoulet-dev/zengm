import type { TeamNum } from "../../../common/types.ts";
import { penalties, penaltyTypes } from "./penalties.ts";
import type { PlayerGameSim } from "./types.ts";

type PenaltyBoxEntry = {
	p: PlayerGameSim;
	penalty: (typeof penalties)[number];
	minutesLeft: number;
	ppo: number;

	// Coincidental majors (fights): the player sits the full penalty, but on-ice strength is unaffected, so these entries are excluded from count() and all power play logic
	coincidental: boolean;
};

const teamNums: [TeamNum, TeamNum] = [0, 1];

class PenaltyBox {
	onPenaltyOver;

	players: [PenaltyBoxEntry[], PenaltyBoxEntry[]];

	constructor(
		onPenaltyOver: (arg: {
			t: TeamNum;
			p: PlayerGameSim;
			minutesAgo: number;
			ppo: number;
			coincidental: boolean;
		}) => void,
	) {
		this.onPenaltyOver = onPenaltyOver;
		this.players = [[], []];
	}

	add(
		t: TeamNum,
		p: PlayerGameSim,
		penalty: (typeof penalties)[number],
		coincidental: boolean = false,
	) {
		const penaltyType = penaltyTypes[penalty.type];

		this.players[t].push({
			p,
			penalty,
			minutesLeft: penaltyType.minutes,

			// Always initialize at 0, because even if this seems like a power play, there could be an offsetting penalty set immediately after this
			ppo: 0,
			coincidental,
		});
	}

	// On-ice strength impact only - coincidental sitters are physically in the box (see has) but don't cost their team a skater
	count(t: TeamNum) {
		return this.players[t].filter((entry) => !entry.coincidental).length;
	}

	has(t: TeamNum, p: PlayerGameSim) {
		return this.players[t].some((entry) => entry.p === p);
	}

	getPowerPlayTeam() {
		const counts = [this.count(0), this.count(1)] as const;
		let powerPlayTeam: TeamNum | undefined;
		if (counts[0] > counts[1]) {
			powerPlayTeam = 1;
		} else if (counts[1] > counts[0]) {
			powerPlayTeam = 0;
		}

		return {
			powerPlayTeam,
			strengthDifference: Math.abs(counts[0] - counts[1]),
		};
	}

	getShortHandedTeam() {
		const { powerPlayTeam } = this.getPowerPlayTeam();

		if (powerPlayTeam === 0) {
			return 1;
		}

		if (powerPlayTeam === 1) {
			return 0;
		}

		return undefined;
	}

	goal(scoringTeam: TeamNum) {
		const shortHandedTeam = this.getShortHandedTeam();

		// If no team has advantage (such as 4 on 4), then nobody gets out of the penalty box
		if (shortHandedTeam === undefined) {
			return;
		}

		// If it's a shorthanded goal, then nobody gets out of the penalty box
		if (scoringTeam === shortHandedTeam) {
			return;
		}

		// Must have been a power play goal!

		for (const entry of this.players[shortHandedTeam]) {
			// Coincidental penalties don't contribute to the power play, so a PP goal never shortens them
			if (entry.coincidental) {
				continue;
			}

			const penaltyType = penaltyTypes[entry.penalty.type];
			if (penaltyType.minutesReducedAfterGoal > 0) {
				entry.minutesLeft -= penaltyType.minutesReducedAfterGoal;
				if (entry.minutesLeft < 0) {
					entry.minutesLeft = 0;
				}

				// Only let one guy out of the penalty box
				break;
			}
		}

		this.checkIfPenaltiesOver();

		for (const entry of this.players[shortHandedTeam]) {
			// http://fs.ncaa.org/Docs/stats/Stats_Manuals/IceHockey/2012EZ.pdf - since a major does not expire, after N goals have been scored during that penalty, it counts as N+1 PPO. Coincidental majors never create a power play, so they don't count.
			if (entry.penalty.type === "major" && !entry.coincidental) {
				entry.ppo += 1;
			}
		}
	}

	advanceClock(minutes: number) {
		if (this.players[0].length === 0 && this.players[1].length === 0) {
			return;
		}

		const shortHandedTeam = this.getShortHandedTeam();

		for (const t of teamNums) {
			for (const entry of this.players[t]) {
				entry.minutesLeft -= minutes;

				// Some time has passed with an advantage. Track it as a PPO. This would double count two simultaneous penalties, but that would be a very contrived situation in the current game sim code. Coincidental majors don't cause the advantage, so they never count.
				if (t === shortHandedTeam && entry.ppo === 0 && !entry.coincidental) {
					entry.ppo = 1;
				}
			}
		}

		this.checkIfPenaltiesOver();
	}

	checkIfPenaltiesOver() {
		const expired: [TeamNum, PenaltyBoxEntry][] = [];
		for (const t of [0, 1] as const) {
			if (this.players[t].length === 0) {
				continue;
			}

			this.players[t] = this.players[t].filter((entry) => {
				if (entry.minutesLeft > 0) {
					return true;
				}

				expired.push([t, entry]);
				return false;
			});
		}

		// onPenaltyOver must run only after both boxes are updated - it reads count(), which drives on-ice strength (and, at 3-on-3, both teams' skater counts)
		for (const [t, entry] of expired) {
			this.onPenaltyOver({
				t,
				p: entry.p,
				minutesAgo: -entry.minutesLeft,
				ppo: entry.ppo,
				coincidental: entry.coincidental,
			});
		}
	}

	splitUpAdvanceClock(minutes: number) {
		if (this.players[0].length === 0 && this.players[1].length === 0) {
			return [minutes];
		}

		const needToStopAt = new Set<number>([minutes]);

		for (const t of [0, 1] as const) {
			for (const entry of this.players[t]) {
				if (entry.minutesLeft < minutes) {
					needToStopAt.add(entry.minutesLeft);
				}
			}
		}

		const minutesArray = Array.from(needToStopAt).sort((a, b) => a - b);

		return minutesArray.map((x, i) => {
			if (i === 0) {
				return x;
			}

			return x - minutesArray[i - 1]!;
		});
	}
}

export default PenaltyBox;
