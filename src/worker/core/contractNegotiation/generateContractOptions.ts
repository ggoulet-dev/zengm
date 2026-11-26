import { PHASE } from "../../../common/constants.ts";
import { CLAUSE_MIN_YEARS } from "../../../common/constants.hockey.ts";
import type {
	ContractClause,
	FlatContractInfo,
	MoodTrait,
	Negotiation,
} from "../../../common/types.ts";
import { range } from "../../../common/utils.ts";
import g from "../../util/g.ts";
import helpers from "../../util/helpers.ts";
import { getContractStartSeason } from "../../util/getContractStartSeason.ts";
import accept from "./accept.ts";
import { clausesEnabled, waivePremiumAmount } from "../player/clause.hockey.ts";

export const generateContractOptions = async (
	negotiation: Negotiation,
	contract: FlatContractInfo,
	ovr: number,
	clauseInfo?: {
		clause: ContractClause;
		moodTraits: MoodTrait[];
		name: string;
	},
) => {
	let growthFactor = 0.15;

	// Modulate contract amounts based on last digit of ovr (add some deterministic noise)
	growthFactor += (ovr % 10) * 0.01 - 0.05;
	const startSeason = getContractStartSeason();
	let found: number | undefined;

	const allowedLengths = range(
		g.get("minContractLength"),
		g.get("maxContractLength") + 1,
	);

	const contractOptions: {
		exp: number;
		years: number;
		amount: number;
		smallestAmount: boolean;
		disabledReason?: string;
		clause?: ContractClause;
		amountNoClause?: number;
		disabledReasonNoClause?: string;
	}[] = allowedLengths.map((contractLength, i) => {
		const contractOption = {
			exp: startSeason + contractLength - 1,
			years: contractLength,
			amount: 0,
			smallestAmount: false,
		};

		if (contractOption.exp === contract.exp) {
			contractOption.amount = contract.amount;
			contractOption.smallestAmount = true;
			found = i;
		}

		return contractOption;
	});

	if (found === undefined) {
		contractOptions[0]!.amount = contract.amount;
		contractOptions[0]!.smallestAmount = true;
		found = 0;
	}

	// From the desired contract, ask for more money for less or more years
	for (const [i, contractOption] of contractOptions.entries()) {
		const factor = 1 + Math.abs(found - i) * growthFactor;
		contractOption.amount = contractOptions[found]!.amount * factor;
		contractOption.amount =
			helpers.roundContract(contractOption.amount * 1000) / 1000;
	}

	const possible = contractOptions.filter((contractOption) => {
		if (contractOption.smallestAmount) {
			return true;
		}

		if (
			g.get("challengeNoFreeAgents") &&
			g.get("phase") !== PHASE.RESIGN_PLAYERS &&
			contractOption.amount * 1000 > g.get("minContract")
		) {
			return false;
		}

		return contractOption.amount * 1000 <= g.get("maxContract");
	});

	for (const row of possible) {
		const withClause =
			clauseInfo !== undefined &&
			clausesEnabled() &&
			row.years >= CLAUSE_MIN_YEARS;
		const clause = withClause ? clauseInfo.clause : undefined;

		const disabledReason = await accept({
			negotiation,
			amount: Math.round(row.amount * 1000),
			exp: row.exp,
			clause,
			dryRun: true,
		});
		if (typeof disabledReason === "string") {
			row.disabledReason = disabledReason;
		}

		if (withClause) {
			row.clause = clauseInfo.clause;
			const amountNoClause = waivePremiumAmount(
				row.amount * 1000,
				clauseInfo.clause,
				clauseInfo.moodTraits,
			);
			row.amountNoClause = amountNoClause / 1000;
			if (amountNoClause > g.get("maxContract")) {
				row.disabledReasonNoClause = `${clauseInfo.name} won't sign at this salary without his clause.`;
			} else {
				const reason = await accept({
					negotiation,
					amount: amountNoClause,
					exp: row.exp,
					dryRun: true,
				});
				if (reason !== undefined) {
					row.disabledReasonNoClause = reason;
				}
			}
		}
	}

	return possible;
};
