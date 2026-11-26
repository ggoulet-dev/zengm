import { player, team } from "../index.ts";
import cancel from "./cancel.ts";
import { idb } from "../../db/index.ts";
import { g, helpers, toUI } from "../../util/index.ts";
import type {
	Conditions,
	ContractClause,
	FlatContractInfo,
	Negotiation,
} from "../../../common/types.ts";
import { PHASE, PLAYER } from "../../../common/constants.ts";
import { CLAUSE_MIN_YEARS } from "../../../common/constants.hockey.ts";
import {
	clausesEnabled,
	contractYears,
	waivePremiumAmount,
} from "../player/clause.hockey.ts";
import { getRfaRightsTid } from "../freeAgents/rfa.hockey.ts";
import {
	findCompensationPicks,
	getOfferSheetCompensationRounds,
	resolveOfferSheet,
} from "../freeAgents/offerSheet.hockey.ts";
import { actualPhase } from "../../util/actualPhase.ts";
import { getContractDemand } from "../contract/index.ts";

/**
 * Accept the player's offer.
 *
 * If successful, then the team's current roster will be displayed.
 *
 * @memberOf core.contractNegotiation
 * @param {number} pid An integer that must correspond with the player ID of a player in an ongoing negotiation.
 * @return {Promise.<string=>} If an error occurs, resolves to a string error message.
 */
const accept = async <
	DryRun extends boolean,
	SuccessReturn extends (DryRun extends true ? void : () => Promise<boolean>),
>({
	negotiation,
	amount,
	exp,
	clause: clauseInput,
	dryRun,
	conditions,
}: {
	negotiation: Negotiation;
	amount: number;
	exp: number;
	clause?: ContractClause;
	dryRun: DryRun;
	conditions?: Conditions;
}) => {
	const salaryCapType = g.get("salaryCapType");
	const tid = g.get("userTid");

	if (salaryCapType !== "none") {
		const payroll = await team.getPayroll(tid);
		const birdException = negotiation.resigning && salaryCapType === "soft";

		// If this contract brings team over the salary cap, it's not a minimum contract, and it's not re-signing a current
		// player with the Bird exception, ERROR!
		if (
			!birdException &&
			payroll + amount - 1 > g.get("salaryCap") &&
			amount - 1 > g.get("minContract")
		) {
			return `You cannot go over the salary cap to sign ${
				salaryCapType === "hard" ? "players" : "free agents"
			} to contracts higher than the minimum salary.`;
		}
	}

	// This error is for sanity checking in multi team mode. Need to check for existence of negotiation.tid because it
	// wasn't there originally and I didn't write upgrade code. Can safely get rid of it later.
	if (negotiation.tid !== undefined && negotiation.tid !== tid) {
		return `This negotiation was started by the ${
			g.get("teamInfoCache")[negotiation.tid]?.region
		} ${g.get("teamInfoCache")[negotiation.tid]?.name} but you are the ${
			g.get("teamInfoCache")[tid]?.region
		} ${
			g.get("teamInfoCache")[tid]?.name
		}. Either switch teams or cancel this negotiation.`;
	}

	const p = await idb.cache.players.get(negotiation.pid);
	if (!p) {
		return "Invalid pid";
	}

	// Only the clause he asks for can be included; leaving it out is the premium option
	if (
		clauseInput !== undefined &&
		clauseInput !== getContractDemand(p).clause
	) {
		return "Invalid contract clause.";
	}

	// Short contracts and leagues without clauses never carry one
	const clauseApplies =
		clausesEnabled() &&
		getContractDemand(p).clause !== undefined &&
		contractYears(exp) >= CLAUSE_MIN_YEARS;
	const clause = clauseApplies ? clauseInput : undefined;

	// Make sure the user didn't do something in another tab to change the willingness to negotiate, such as trading away players
	const mood = await player.moodInfo(p, tid);
	if (!mood.willing) {
		return "Player is no longer willing to negotiate.";
	}

	// Signing without the clause he asks for costs a premium, whoever calls this
	if (clauseApplies && clause === undefined) {
		const minAmount = waivePremiumAmount(
			mood.contractAmount,
			getContractDemand(p).clause!,
			p.moodTraits,
		);
		if (amount < minAmount) {
			return `${p.firstName} ${p.lastName} won't sign without his clause for less than ${helpers.formatCurrency(
				minAmount / 1000,
				"M",
			)} per year.`;
		}
	}

	const phase = actualPhase();

	const contract: FlatContractInfo = {
		amount,
		exp,
	};
	if (clause !== undefined) {
		contract.clause = clause;
	}
	if (getContractDemand(p).rookie && phase === PHASE.RESIGN_PLAYERS) {
		// Not sure if the phase condition is necessary. The purpose of this is for hard cap rookies with rookie contract scale.
		contract.rookie = true;
	}

	// Hockey RFA: signing another team's tendered RFA is an offer sheet - they can match it, or take draft pick compensation from you
	const rfaRightsTid = getRfaRightsTid(p);
	if (rfaRightsTid !== undefined && rfaRightsTid !== g.get("userTid")) {
		const rounds = getOfferSheetCompensationRounds(amount);
		const picks = await findCompensationPicks(g.get("userTid"), rounds);
		if (!picks) {
			return `You cannot sign this restricted free agent to an offer sheet of that size because you do not own the draft picks required as compensation (your own ${rounds
				.map((round) => helpers.ordinal(round))
				.join(" and ")} round pick${rounds.length > 1 ? "s" : ""}).`;
		}

		if (!dryRun) {
			const result = await resolveOfferSheet({
				p,
				offerTid: g.get("userTid"),
				contract,
				conditions,
			});
			await cancel(negotiation.pid);

			if (result === "matched") {
				return `The ${g.get("teamInfoCache")[rfaRightsTid]?.region} ${
					g.get("teamInfoCache")[rfaRightsTid]?.name
				} matched your offer sheet and kept ${p.firstName} ${p.lastName}.`;
			}
		}

		// Nothing to roll back: the offer sheet already resolved
		return (dryRun ? undefined : () => Promise.resolve(false)) as SuccessReturn;
	}

	if (!dryRun) {
		const rollbackInfo = {
			numDaysFreeAgent: p.numDaysFreeAgent,
			numPlayersTradedAwayNormalized: helpers.deepCopy(
				p.numPlayersTradedAwayNormalized,
			),
			jerseyNumber: p.jerseyNumber,
			contractDemand: helpers.deepCopy(p.contractDemand),
			contracts: [...p.contracts],
			transactions: helpers.deepCopy(p.transactions),
		};

		const eid = await player.sign(p, tid, contract, phase);
		await idb.cache.players.put(p);
		await cancel(negotiation.pid);

		// Rollback
		return (async () => {
			const p = await idb.cache.players.get(negotiation.pid);
			if (!p) {
				return false;
			}

			if (p.tid !== tid) {
				return false;
			}

			Object.assign(p, rollbackInfo);
			p.tid = PLAYER.FREE_AGENT;

			if (phase === PHASE.RESIGN_PLAYERS) {
				await idb.cache.negotiations.add({
					pid: p.pid,
					tid,
					resigning: true,
				});
			}

			await idb.cache.players.put(p);
			await idb.cache.events.delete(eid);

			void toUI("realtimeUpdate", [["playerMovement"]]);

			return true;
		}) as SuccessReturn;
	}

	return undefined as SuccessReturn;
};

export default accept;
