import { useState, type CSSProperties } from "react";
import { OverlayTrigger, Popover } from "react-bootstrap";
import { RecordAndPlayoffs } from "../../components/RecordAndPlayoffs.tsx";
import { helpers } from "../../util/helpers.ts";
import { toWorker } from "../../util/toWorker.ts";
import InstructionsAndSortButtons from "./InstructionsAndSortButtons.tsx";
import PlayThroughInjurySliders from "./PlayThroughInjuriesSliders.tsx";
import { type LocalStateUI, type View } from "../../../common/types.ts";
import { bySport } from "../../../common/sportFunctions.ts";
import Note from "../Player/Note.tsx";
import { RosterComposition } from "../../components/RosterComposition.tsx";
import { PlusMinus } from "../../components/PlusMinus.tsx";
import { useLocal } from "../../util/local.ts";

const fontSizeLarger = { fontSize: "larger" };

const TeamRating = ({
	ovr,
	ovrCurrent,
}: {
	ovr: number;
	ovrCurrent: number;
}) => {
	const [showCurrent, setShowCurrent] = useState(true);

	if (ovr === ovrCurrent) {
		return `${ovr}/100`;
	}

	const title = showCurrent
		? "Current rating, including injuries"
		: "Rating when healthy";
	const rating = showCurrent ? ovrCurrent : ovr;
	const className = showCurrent ? "text-danger" : undefined;

	return (
		<>
			<button
				type="button"
				className="btn btn-link p-0 border-0 align-baseline"
				title={title}
				onClick={() => setShowCurrent(!showCurrent)}
			>
				<span className={className}>{rating}</span>/100
			</button>
		</>
	);
};

const PayrollAndPenalties = ({
	isCurrentSeason,
	luxuryPayroll,
	luxuryTaxAmount,
	minPayroll,
	minPayrollAmount,
	payroll,
}: {
	isCurrentSeason: boolean;
} & Pick<View<"roster">, "luxuryTaxAmount" | "minPayrollAmount" | "payroll"> &
	Pick<LocalStateUI, "luxuryPayroll" | "minPayroll">) => {
	const payrollString = helpers.formatCurrency(payroll ?? 0, "M");

	if (luxuryTaxAmount === undefined || minPayrollAmount === undefined) {
		return payrollString;
	}

	if (luxuryTaxAmount === 0 && minPayrollAmount === 0) {
		return payrollString;
	}

	return (
		<OverlayTrigger
			trigger="click"
			placement="auto"
			overlay={
				<Popover>
					<Popover.Body>
						{isCurrentSeason ? (
							<>
								{luxuryTaxAmount > 0 ? (
									<p>
										Payroll is over the luxury tax limit of{" "}
										{helpers.formatCurrency(luxuryPayroll, "M")}. Projected
										penalty:{" "}
										<span className="text-danger">
											{helpers.formatCurrency(luxuryTaxAmount, "M")}
										</span>
									</p>
								) : null}
								{minPayrollAmount > 0 ? (
									<p>
										Payroll is under the minimum payroll limit of{" "}
										{helpers.formatCurrency(minPayroll, "M")}. Projected
										penalty:{" "}
										<span className="text-danger">
											{helpers.formatCurrency(minPayrollAmount, "M")}
										</span>
									</p>
								) : null}
							</>
						) : (
							<>
								{luxuryTaxAmount > 0 ? (
									<p>
										Luxury tax paid:{" "}
										<span className="text-danger">
											{helpers.formatCurrency(luxuryTaxAmount, "M")}
										</span>
									</p>
								) : null}
								{minPayrollAmount > 0 ? (
									<p>
										Minimum payroll tax paid:{" "}
										<span className="text-danger">
											{helpers.formatCurrency(minPayrollAmount, "M")}
										</span>
									</p>
								) : null}
							</>
						)}
					</Popover.Body>
				</Popover>
			}
			rootClose
		>
			<button className="btn btn-link p-0 border-0 align-baseline text-danger">
				{payrollString}
			</button>
		</OverlayTrigger>
	);
};

const TopStuff = ({
	buriedCap,
	currentSeason,
	editable,
	farmSystem,
	luxuryTaxAmount,
	maxContracts,
	minPayrollAmount,
	numFarmPlayers,
	numTotalContracts,
	openRosterSpots,
	payroll,
	players,
	playoffsByConf,
	profit,
	season,
	showTradeFor,
	showTradingBlock,
	t,
	teamStatus,
	tid,
	usePts,
}: Pick<
	View<"roster">,
	| "buriedCap"
	| "editable"
	| "farmSystem"
	| "luxuryTaxAmount"
	| "maxContracts"
	| "minPayrollAmount"
	| "numTotalContracts"
	| "payroll"
	| "players"
	| "playoffsByConf"
	| "season"
	| "showTradeFor"
	| "showTradingBlock"
	| "t"
	| "teamStatus"
	| "tid"
	| "usePts"
> & {
	currentSeason: number;
	numFarmPlayers: number;
	openRosterSpots: number;
	profit: number;
}) => {
	const {
		budget,
		challengeNoRatings,
		godMode,
		luxuryPayroll,
		minPayroll,
		salaryCap,
		salaryCapType,
		userTid,
	} = useLocal([
		"budget",
		"challengeNoRatings",
		"godMode",
		"luxuryPayroll",
		"minPayroll",
		"salaryCap",
		"salaryCapType",
		"userTid",
	]);

	const logoStyle: CSSProperties = {
		margin: "0.25rem 1rem 0 0",
	};
	if (t.seasonAttrs.imgURL) {
		logoStyle.display = "inline";
		logoStyle.backgroundImage = `url('${t.seasonAttrs.imgURL}')`;
	}

	const recordAndPlayoffs =
		t.seasonAttrs !== undefined ? (
			<>
				Record:{" "}
				<RecordAndPlayoffs
					season={season}
					won={t.seasonAttrs.won}
					lost={t.seasonAttrs.lost}
					otl={t.seasonAttrs.otl}
					tied={t.seasonAttrs.tied}
					roundsWonText={t.roundsWonText}
					option="noSeason"
				/>
			</>
		) : (
			"Season not found"
		);

	let marginOfVictory = 0;
	if (
		bySport({
			baseball: true,
			basketball: false,
			football: true,
			hockey: true,
		})
	) {
		if (t.stats.gp !== 0) {
			marginOfVictory = (t.stats.pts - t.stats.oppPts) / t.stats.gp;
		}
	} else {
		marginOfVictory = t.stats.pts - t.stats.oppPts;
	}

	const isCurrentSeason = season === currentSeason;

	return (
		<>
			{t.name !== t.seasonAttrs.name || t.region !== t.seasonAttrs.region ? (
				<h3>
					{t.seasonAttrs.region} {t.seasonAttrs.name}
				</h3>
			) : null}
			{isCurrentSeason && payroll !== undefined && salaryCapType !== "none" ? (
				<div className="gm-card p-3 mb-3">
					<div className="d-flex justify-content-between align-items-baseline flex-wrap gap-2">
						<span className="gm-label">Payroll</span>
						<span className="gm-display fs-4">
							{helpers.formatCurrency(payroll / 1000, "M")}
							<span className="fs-6" style={{ color: "var(--gm-muted)" }}>
								{" "}
								/ {helpers.formatCurrency(salaryCap / 1000, "M")}
							</span>
						</span>
					</div>
					<div className="gm-meter d-flex mt-2">
						<div
							style={{
								width: `${Math.min(100, Math.max(0, ((payroll - buriedCap) / salaryCap) * 100))}%`,
								borderRadius: 0,
							}}
						/>
						{farmSystem && buriedCap > 0 ? (
							<div
								style={{
									width: `${Math.min(100, (buriedCap / salaryCap) * 100)}%`,
									background: "var(--gm-blue-soft)",
									borderRadius: 0,
								}}
							/>
						) : null}
					</div>
					<div
						className="d-flex flex-wrap gap-3 mt-2 small"
						style={{ color: "var(--gm-muted)" }}
					>
						<span>
							{farmSystem ? "Active contracts" : "Roster"}{" "}
							{helpers.formatCurrency((payroll - buriedCap) / 1000, "M")}
						</span>
						{farmSystem && buriedCap > 0 ? (
							<span>
								Buried farm {helpers.formatCurrency(buriedCap / 1000, "M")}
							</span>
						) : null}
						<span>
							{payroll <= salaryCap ? "Space" : "Over cap"}{" "}
							<b style={{ color: "var(--gm-text)" }}>
								{helpers.formatCurrency(
									Math.abs(salaryCap - payroll) / 1000,
									"M",
								)}
							</b>
						</span>
					</div>
				</div>
			) : null}
			<div
				className="d-flex flex-wrap mb-3"
				style={{
					gap: "1rem 6rem",
				}}
			>
				<div className="d-flex">
					<div className="team-picture" style={logoStyle} />
					<div>
						<div>
							<div style={fontSizeLarger}>{recordAndPlayoffs}</div>
							{t.rank !== undefined ? (
								<div>
									{helpers.ordinal(t.rank)} in{" "}
									{playoffsByConf ? "conference" : "league"}
									{t.gb >= 0 && t.rank > 1 ? (
										<>
											, {t.gb}{" "}
											{usePts ? (
												<span title="Points Back">PB</span>
											) : (
												<span title="Games Back">GB</span>
											)}
										</>
									) : (
										<>
											, {-t.gb}{" "}
											{usePts ? (
												<span title="Points Ahead">PA</span>
											) : (
												<span title="Games Ahead">GA</span>
											)}
										</>
									)}
								</div>
							) : null}
							{!challengeNoRatings ? (
								<div>
									Team rating:{" "}
									<TeamRating ovr={t.ovr} ovrCurrent={t.ovrCurrent} />
								</div>
							) : null}
							<div className="d-flex gap-3">
								<div>
									<span title="Average margin of victory">MOV</span>:{" "}
									<PlusMinus>{marginOfVictory}</PlusMinus>
								</div>
								<div>
									<span title="Average age, weighted by minutes played">
										Age
									</span>
									: {t.seasonAttrs.avgAge?.toFixed(1)}
								</div>
							</div>
						</div>

						{isCurrentSeason ? (
							<div className="mt-3">
								{openRosterSpots} open{farmSystem ? " active" : ""} roster spots
							</div>
						) : null}
						{isCurrentSeason && farmSystem ? (
							<div>
								Minors: {numFarmPlayers}{" "}
								{helpers.plural("player", numFarmPlayers)} &middot; Contracts:{" "}
								{numTotalContracts}/{maxContracts}
								{buriedCap > 0 ? (
									<>
										{" "}
										&middot;{" "}
										<span title="Salary of players in the minors still counting against the cap (the buried-contract relief covers the rest)">
											Buried cap:{" "}
											{helpers.formatCurrency(buriedCap / 1000, "M")}
										</span>
									</>
								) : null}
							</div>
						) : null}
						{payroll !== undefined ? (
							<div>
								{isCurrentSeason ? "Payroll" : "End of season payroll"}:{" "}
								<PayrollAndPenalties
									isCurrentSeason={isCurrentSeason}
									luxuryPayroll={luxuryPayroll / 1000}
									luxuryTaxAmount={
										luxuryTaxAmount !== undefined
											? luxuryTaxAmount / 1000
											: undefined
									}
									minPayroll={minPayroll / 1000}
									minPayrollAmount={
										minPayrollAmount !== undefined
											? minPayrollAmount / 1000
											: undefined
									}
									payroll={payroll / 1000}
								/>
							</div>
						) : null}
						{isCurrentSeason && salaryCapType !== "none" ? (
							<div>
								Salary cap: {helpers.formatCurrency(salaryCap / 1000, "M")}
							</div>
						) : null}
						{isCurrentSeason && budget ? (
							<div>Profit: {helpers.formatCurrency(profit, "M")}</div>
						) : null}
						{isCurrentSeason && showTradeFor ? (
							<div>Strategy: {t.strategy}</div>
						) : null}
						{teamStatus?.status ? (
							<div>
								Status: {teamStatus.status}
								{challengeNoRatings
									? null
									: `, needs: ${teamStatus.needs.length > 0 ? teamStatus.needs.join(", ") : "none"}`}
							</div>
						) : null}
					</div>
				</div>
				<div
					className="d-flex flex-wrap"
					style={{
						gap: "1rem 3rem",
					}}
				>
					{isCurrentSeason ? (
						<>
							<div className="d-flex flex-column gap-3">
								<RosterComposition players={players} />
								{godMode && tid !== userTid ? (
									<button
										className="btn btn-god-mode"
										onClick={async () => {
											await toWorker("main", "takeControlTeam", tid);
										}}
									>
										Take control of this team
									</button>
								) : null}
							</div>
							{showTradingBlock ? (
								<div>
									<PlayThroughInjurySliders key={tid} t={t} />
								</div>
							) : null}
						</>
					) : null}
				</div>
			</div>
			<InstructionsAndSortButtons
				keepRosterSorted={t.keepRosterSorted}
				editable={editable}
				tid={tid}
			/>

			<div className="mb-3">
				<Note
					key={JSON.stringify([tid, season])}
					note={t.seasonAttrs.note}
					info={{
						type: "teamSeason",
						tid,
						season,
					}}
				/>
			</div>

			{editable ? (
				<div className="mb-3">
					Click or drag row handles to move players between the starting lineup{" "}
					<span className="table-info legend-square" /> and the bench{" "}
					<span className="table-secondary legend-square" />.
				</div>
			) : season !== currentSeason ? (
				<div className="mb-3">
					Players still on this team are{" "}
					<span className="text-info">highlighted in blue</span>. Players in the
					Hall of Fame are{" "}
					<span className="text-danger">highlighted in red</span>.
				</div>
			) : null}
		</>
	);
};

export default TopStuff;
