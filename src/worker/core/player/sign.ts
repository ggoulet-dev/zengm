import { PHASE } from "../../../common/constants.ts";
import { g, helpers, local, logEvent } from "../../util/index.ts";
import type { Phase, Player, FlatContractInfo } from "../../../common/types.ts";
import genJerseyNumber from "./genJerseyNumber.ts";
import setJerseyNumber from "./setJerseyNumber.ts";
import { ensureNoTradeTids } from "./clause.hockey.ts";
import { addContract, createContract } from "../contract/index.ts";

const sign = async (
	p: Player,
	tid: number,
	contractInput: FlatContractInfo,
	phase: Phase,
) => {
	local.undoLog.invalidate("transaction");

	const isRookie =
		p.stats.length === 0 &&
		p.draft.year === g.get("season") &&
		p.draft.tid === tid;

	// Signing anywhere ends restricted free agency (hockey). The rights team re-signing its own RFA counts as a re-signing, even during free agency.
	const rfaResign = p.rfaTid !== undefined && p.rfaTid === tid;
	delete p.rfaTid;

	p.tid = tid;
	p.numDaysFreeAgent = 0;
	p.gamesUntilTradable = isRookie ? 0 : Math.round(0.17 * g.get("numGames")); // 14 for basketball, 3 for football
	delete p.numPlayersTradedAwayNormalized;

	// Handle stats if the season is in progress. Otherwise, not needed until next season.
	if (phase <= PHASE.PLAYOFFS) {
		setJerseyNumber(p, await genJerseyNumber(p));
	}

	let score = p.valueFuzz - 45;
	if (__SPORT === "football") {
		score -= 7;
	}
	score = Math.round(helpers.bound(score, 0, Infinity));

	// Copy so later changes to the contract demand don't affect this
	const contractSummary: FlatContractInfo = {
		amount: contractInput.amount,
		exp: contractInput.exp,
	};
	if (contractInput.rookie) {
		contractSummary.rookie = true;
	}
	if (__SPORT === "hockey" && contractInput.clause) {
		contractSummary.clause = contractInput.clause;
	}

	// Sigh, don't know why this is needed, but people tell me that sometimes the #1 pick has a massively negative contract
	if (contractSummary.amount < 0) {
		contractSummary.amount = g.get("minContract");
	}

	const resigning =
		(phase === PHASE.RESIGN_PLAYERS && p.draft.year !== g.get("season")) ||
		rfaResign;

	const eventType = resigning ? "reSigned" : "freeAgent";
	const eid = await logEvent({
		type: eventType,
		showNotification: false,
		pids: [p.pid],
		tids: [p.tid],
		score,
		contract: contractSummary,
	});

	addContract(
		p,
		createContract({
			contract: contractSummary,
			eid,
			type: contractSummary.rookie
				? "rookie"
				: resigning
					? "reSign"
					: "freeAgent",
		}),
	);
	await ensureNoTradeTids(p);

	const freeAgent = !resigning && !isRookie;
	if (freeAgent) {
		// Signing with a new organization always lands on the active roster. Re-signings and rookie signings preserve a farm assignment (rookies round-trip through free agency every year under a hard cap).
		delete p.farm;

		if (!p.transactions) {
			p.transactions = [];
		}
		p.transactions.push({
			season: g.get("season"),
			phase: g.get("phase"),
			tid: p.tid,
			type: "freeAgent",
			eid,
		});
	}

	return eid;
};

export default sign;
