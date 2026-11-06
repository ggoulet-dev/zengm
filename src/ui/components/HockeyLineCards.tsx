import clsx from "clsx";
import { useState } from "react";
import { NUM_LINES } from "../../common/constants.hockey.ts";
import { range } from "../../common/utils.ts";
import { helpers } from "../util/helpers.ts";
import { PlayerNameLabels } from "./PlayerNameLabels.tsx";
import { OvrBadge } from "./OvrBadge.tsx";
import { PlayerPicture } from "./PlayerPicture.tsx";
import { RatingWithChange } from "./RatingWithChange.tsx";

const getSlots = (pos: string) => {
	if (pos === "F") {
		return {
			numLines: NUM_LINES.F,
			ratingPositions: ["C", "W", "W"],
			slotLabels: ["C", "W", "W"],
			validPositions: ["C", "W"],
			showLineNumbers: true,

			// Depth order is C/W/W, but display the center between his wingers
			displayOrder: [1, 0, 2],
		};
	}

	if (pos === "D") {
		return {
			numLines: NUM_LINES.D,
			ratingPositions: ["D", "D"],
			slotLabels: ["D", "D"],
			validPositions: ["D"],
			showLineNumbers: true,
			displayOrder: [0, 1],
		};
	}

	return {
		numLines: 1,
		ratingPositions: ["G", "G"],
		slotLabels: ["Starter", "Backup"],
		validPositions: ["G"],
		showLineNumbers: false,
		displayOrder: [0, 1],
	};
};

export const HockeyLineCards = ({
	challengeNoRatings,
	editable,
	onSwap,
	players,
	pos,
	teamColors,
	teamJersey,
}: {
	challengeNoRatings: boolean;
	editable: boolean;
	onSwap: (index1: number, index2: number) => Promise<void>;
	players: any[];
	pos: string;
	teamColors?: [string, string, string];
	teamJersey?: string;
}) => {
	const [selectedIndex, setSelectedIndex] = useState<number | undefined>();

	const {
		displayOrder,
		numLines,
		ratingPositions,
		slotLabels,
		validPositions,
		showLineNumbers,
	} = getSlots(pos);

	const numStarters = numLines * ratingPositions.length;

	const handleClick = (index: number) => {
		if (!editable) {
			return;
		}

		if (selectedIndex === undefined) {
			setSelectedIndex(index);
		} else if (selectedIndex === index) {
			setSelectedIndex(undefined);
		} else {
			setSelectedIndex(undefined);
			void onSwap(selectedIndex, index);
		}
	};

	const renderCard = (
		index: number,
		slotLabel?: string,
		ratingPos?: string,
	) => {
		const p = players[index];

		if (!p) {
			return (
				<div
					className="d-flex align-items-center justify-content-center small"
					key={`empty-${index}`}
					style={{
						minHeight: 48,
						border: "1px dashed var(--gm-line)",
						borderRadius: 8,
						color: "var(--gm-muted)",
					}}
				>
					Empty
				</div>
			);
		}

		const naturalPos = p.ratings.pos;
		const ratingPos2 = ratingPos ?? naturalPos;
		const slotLabel2 = slotLabel ?? naturalPos;
		const ovr = challengeNoRatings ? undefined : p.ratings.ovrs[ratingPos2];

		const statsLine =
			pos === "G"
				? `${p.stats.gp} GP, ${helpers.roundStat(p.stats.gaa, "gaa")} GAA, ${helpers.roundStat(p.stats.svPct, "svPct")} SV%`
				: `${p.stats.gp} GP, ${p.stats.g}-${p.stats.a}-${p.stats.pts}`;

		const selected = selectedIndex === index;

		return (
			<div
				className="d-flex align-items-center gap-2 px-2"
				key={p.pid}
				onClick={() => {
					handleClick(index);
				}}
				onKeyDown={(event) => {
					if (editable && (event.key === "Enter" || event.key === " ")) {
						event.preventDefault();
						handleClick(index);
					}
				}}
				role={editable ? "button" : undefined}
				tabIndex={editable ? 0 : undefined}
				style={{
					minHeight: 48,
					border: `1px solid ${selected ? "var(--gm-blue)" : "var(--gm-line-soft)"}`,
					borderRadius: 8,
					background: selected ? "var(--gm-blue-wash)" : "transparent",
				}}
			>
				<span
					className={clsx(
						"gm-chip flex-shrink-0",
						slotLabel === "C" ? "gm-chip-blue" : "gm-chip-muted",
					)}
				>
					{slotLabel2}
				</span>
				<div
					className="flex-shrink-0 overflow-hidden"
					style={{ width: 40, height: 40 }}
				>
					<PlayerPicture
						colors={teamColors}
						face={p.face}
						imgURL={p.imgURL}
						jersey={teamJersey}
						lazy
					/>
				</div>
				<div className="flex-grow-1 overflow-hidden">
					<div className="text-nowrap text-truncate">
						<PlayerNameLabels
							pid={p.pid}
							injury={p.injury}
							skills={p.ratings.skills}
							defaultWatch={p.watch}
							firstName={p.firstName}
							firstNameShort={p.firstNameShort}
							lastName={p.lastName}
						/>
					</div>
					<div
						className="text-nowrap text-truncate small"
						style={{ color: "var(--gm-muted)" }}
					>
						{naturalPos !== ratingPos2 ? (
							<span
								style={
									validPositions.includes(naturalPos)
										? undefined
										: { color: "var(--gm-accent)" }
								}
							>
								({naturalPos}){" "}
							</span>
						) : null}
						{statsLine}
					</div>
				</div>
				{p.injury.gamesRemaining > 0 ? (
					<span className="gm-chip gm-chip-amber flex-shrink-0">INJ</span>
				) : null}
				{ovr !== undefined ? (
					<>
						<OvrBadge ovr={ovr} className="flex-shrink-0" />
						{p.ratings.dovr ? (
							<span className="small flex-shrink-0">
								<RatingWithChange change={p.ratings.dovr} />
							</span>
						) : null}
					</>
				) : null}
			</div>
		);
	};

	const renderGroup = (
		title: string,
		indexes: number[],
		key: string | number,
	) => (
		<div className="gm-card p-3 d-flex flex-column gap-2" key={key}>
			<div className="gm-display fs-5">{title}</div>
			{indexes.map((i) =>
				renderCard(
					i,
					slotLabels[i % ratingPositions.length],
					ratingPositions[i % ratingPositions.length],
				),
			)}
		</div>
	);

	return (
		<div>
			{editable ? (
				<p className="text-body-secondary">
					Click a player, then click another player to swap them.
				</p>
			) : null}
			<div
				className="d-grid gap-3"
				style={{
					gridTemplateColumns:
						"repeat(auto-fit, minmax(min(100%, 260px), 1fr))",
				}}
			>
				{range(numLines).map((line) =>
					renderGroup(
						showLineNumbers
							? `${pos === "F" ? "Line" : "Pair"} ${line + 1}`
							: "Goalies",
						displayOrder.map(
							(slotIndex) => line * ratingPositions.length + slotIndex,
						),
						line,
					),
				)}
			</div>
			{players.length > numStarters ? (
				<>
					<div className="mt-3 mb-2 gm-label">Scratches</div>
					<div
						className="d-grid gap-2"
						style={{
							gridTemplateColumns:
								"repeat(auto-fit, minmax(min(100%, 260px), 1fr))",
						}}
					>
						{range(numStarters, players.length).map((i) => renderCard(i))}
					</div>
				</>
			) : null}
		</div>
	);
};
