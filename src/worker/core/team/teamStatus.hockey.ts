import { ValueChangeCalculator } from "./ValueChangeCalculator.ts";
import { getStatusLabel, getStatusRank } from "./teamNeeds.hockey.ts";

export type TeamStatus = {
	status: string | undefined;

	// Seller to buyer, for sorting
	statusRank: number;
	needs: string[];
};

// One calculator for all teams, so phases and lineups are computed once
export const getTeamsStatus = async (
	tids: number[],
	valueChangeCalculator = new ValueChangeCalculator(),
) => {
	const output: Record<number, TeamStatus> = {};
	for (const tid of tids) {
		const contentionPhase = await valueChangeCalculator.getContentionPhase(tid);
		output[tid] = {
			status: getStatusLabel(contentionPhase),
			statusRank: getStatusRank(contentionPhase),
			needs: (await valueChangeCalculator.getTeamNeeds(tid)).map(
				(need) => need.slot,
			),
		};
	}
	return output;
};
