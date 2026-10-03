'use client';

import type { CashFlow, CashFlowLink, CashFlowNode } from '@open-wallet/contracts';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@open-wallet/ui/components/empty';
import { cn } from '@open-wallet/ui/lib/utils';
import { useEffect, useMemo, useRef, useState } from 'react';
import { categoryColorVar } from '@/lib/category-color';
import { formatCents } from '@/lib/format';

/**
 * Flow diagram: income sources → pivot → spending categories and savings.
 *
 * Written in SVG rather than with recharts: its Sankey component does not allow labels
 * on both sides of the diagram, and that is precisely what makes a flow readable
 * without hovering.
 */

/**
 * The diagram is drawn at 1:1 scale — one SVG unit for one CSS pixel — rather than in a
 * fixed `viewBox` left to stretch. Stretched, an 11 px label fell to 4 px on a phone:
 * the geometry must follow the available width, not the typography.
 */
/** Below this, nothing fits anymore: the diagram scrolls horizontally. */
const MIN_WIDTH = 320;
const NODE_WIDTH = 10;

/**
 * Height of the drawing, dictated by the busiest column.
 *
 * At a fixed height, a long tail of twenty categories was squashed below the
 * readability threshold while a four-category budget left half the card empty. The card
 * therefore grows with the number of categories, up to a cap beyond which the diagram
 * could no longer be seen in one look.
 */
const ROW_HEIGHT = 44;
const MIN_HEIGHT = 340;
const MAX_HEIGHT = 620;

/** Average width of a character at 11 px, to trim labels without measuring them. */
const CHAR_WIDTH = 6.1;
/** Blank between the node and its label, on both sides of the diagram. */
const LABEL_OFFSET = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** The label trimmed to the space it has — to the character, by eye. */
function truncate(label: string, availablePx: number): string {
  const max = Math.floor(availablePx / CHAR_WIDTH);
  if (max < 2) {
    return '';
  }
  return label.length <= max ? label : `${label.slice(0, max - 1).trimEnd()}…`;
}

/** Vertical gap between two nodes of the same column. */
const GAP = 14;
/**
 * Height below which name and amount share a single line.
 *
 * A real budget has a long tail — the last category is worth 2% of the first — and
 * those nodes are not tall enough for two lines. A single one fits in the {@link GAP}
 * separating them from their neighbour, so no category has to stay anonymous.
 */
const TWO_LINE_HEIGHT = 22;

/**
 * Monochrome palette, taken from the `--chart-*` ramp of the design system.
 *
 * The order is not that of the tokens: `--chart-1` is too light for a ribbon at 45%
 * opacity, it would vanish on a white background. Entries therefore darken towards the
 * pivot, and savings stay darker than expenses to stand out from them in the right-hand
 * column.
 */
/**
 * Fallback colour, per column.
 *
 * It now only serves nodes that are not categories of the chart of accounts — the
 * "Income" pivot, "Savings", "Drawn from savings" — and categories nobody has picked a
 * hue for yet.
 */
const GROUP_COLOR: Record<CashFlowNode['group'], string> = {
  income: 'var(--chart-3)',
  pivot: 'var(--chart-5)',
  expense: 'var(--chart-2)',
  savings: 'var(--chart-4)',
};

/** Step of the gradient between two categories of the same hue, as a percentage. */
const SHADE_STEP = 13;
const SHADE_FLOOR = 48;

/**
 * Rank of a node among those sharing its hue.
 *
 * In the overview each category has its colour: everyone is at zero and nothing
 * changes. But expand "Food" and its four children all inherit it — the diagram would
 * become monochrome and the ribbons indistinguishable. The hue is therefore stepped
 * towards the card background, which keeps the family recognizable while separating its
 * members. The pivot is out of the ranking: it carries the total, it stays at full
 * intensity.
 */
function shadeRanks(nodes: readonly CashFlowNode[]): Map<string, number> {
  const used = new Map<string, number>();
  const ranks = new Map<string, number>();

  for (const node of nodes) {
    if (!node.color || node.group === 'pivot') {
      ranks.set(node.id, 0);
      continue;
    }
    const rank = used.get(node.color) ?? 0;
    ranks.set(node.id, rank);
    used.set(node.color, rank + 1);
  }

  return ranks;
}

/** The hue of the category, stepped by its rank, or the colour of its column. */
function nodeColor(node: CashFlowNode, rank: number): string {
  const base = categoryColorVar(node.color) ?? GROUP_COLOR[node.group];
  if (rank === 0) {
    return base;
  }
  const weight = Math.max(SHADE_FLOOR, 100 - rank * SHADE_STEP);
  return `color-mix(in oklab, ${base} ${weight}%, var(--card))`;
}

interface LaidOutNode extends CashFlowNode {
  depth: number;
  incoming: LaidOutLink[];
  outgoing: LaidOutLink[];
  x: number;
  y: number;
  height: number;
  isLast: boolean;
  /** Space available for the label, on the side where it sits. */
  labelSpace: number;
}

interface Diagram {
  nodes: LaidOutNode[];
  links: LaidOutLink[];
  /** Derived from the number of categories, not from the width: see {@link ROW_HEIGHT}. */
  height: number;
}

interface LaidOutLink extends CashFlowLink {
  index: number;
  from: LaidOutNode;
  to: LaidOutNode;
  height: number;
  ySource: number;
  yTarget: number;
}

/**
 * Sankey layout, at the width actually available.
 *
 * The depth of a node is the length of the longest path leading to it: a node therefore
 * always sits to the right of all its predecessors, which guarantees that no ribbon
 * flows upstream.
 */
function layout({ nodes, links }: CashFlow, width: number): Diagram {
  const byId = new Map<string, LaidOutNode>(
    nodes.map((node) => [
      node.id,
      {
        ...node,
        depth: 0,
        incoming: [],
        outgoing: [],
        x: 0,
        y: 0,
        height: 0,
        isLast: false,
        labelSpace: 0,
      },
    ]),
  );

  const ribbons: LaidOutLink[] = [];
  links.forEach((link, index) => {
    const from = byId.get(link.source);
    const to = byId.get(link.target);
    if (!from || !to) {
      return;
    }
    const ribbon: LaidOutLink = {
      ...link,
      index,
      from,
      to,
      height: 0,
      ySource: 0,
      yTarget: 0,
    };
    from.outgoing.push(ribbon);
    to.incoming.push(ribbon);
    ribbons.push(ribbon);
  });

  // Relaxation: at most one pass per node is enough to stabilize the depths.
  for (let pass = 0; pass < nodes.length; pass++) {
    let moved = false;
    for (const ribbon of ribbons) {
      if (ribbon.to.depth < ribbon.from.depth + 1) {
        ribbon.to.depth = ribbon.from.depth + 1;
        moved = true;
      }
    }
    if (!moved) {
      break;
    }
  }

  const all = [...byId.values()];
  const maxDepth = Math.max(...all.map((node) => node.depth));
  const columns = Array.from({ length: maxDepth + 1 }, (_, depth) =>
    all.filter((node) => node.depth === depth),
  );

  const crowd = Math.max(...columns.map((column) => column.length));
  const height = clamp(crowd * ROW_HEIGHT, MIN_HEIGHT, MAX_HEIGHT);

  // Recentred on a category, the diagram only has a silent pivot in its first column:
  // the margin reserved for left-hand labels no longer makes sense, and keeping it
  // would leave a quarter of the card empty.
  const hasLeftLabels = columns[0]?.some((node) => node.group !== 'pivot') ?? false;
  // Label margins follow the width: at full card they keep their original comfort, on a
  // phone they tighten down to a floor — below which a category name means nothing
  // anymore — instead of eating up the whole drawing area.
  const padLeft = hasLeftLabels ? clamp(Math.round(width * 0.26), 96, 170) : GAP;
  const padRight = clamp(Math.round(width * 0.28), 104, 190);
  const step = maxDepth > 0 ? (width - padLeft - padRight - NODE_WIDTH) / maxDepth : 0;

  // The scale is dictated by the busiest column: it is the only one that still has to
  // fit the height once the gaps are deducted.
  const scale = Math.min(
    ...columns.map((column) => {
      const total = column.reduce((sum, node) => sum + node.amountCents, 0);
      return total > 0 ? (height - (column.length - 1) * GAP) / total : Number.POSITIVE_INFINITY;
    }),
  );

  for (const [depth, column] of columns.entries()) {
    const block =
      column.reduce((sum, node) => sum + node.amountCents * scale, 0) + (column.length - 1) * GAP;
    let y = (height - block) / 2;
    for (const node of column) {
      node.x = padLeft + depth * step;
      node.height = node.amountCents * scale;
      node.y = y;
      node.isLast = depth === maxDepth;
      // A label in an intermediate column sits on the left, above the ribbons: it only
      // has the gap between two columns to itself.
      node.labelSpace =
        (node.isLast ? padRight : depth === 0 ? padLeft : step - NODE_WIDTH) - LABEL_OFFSET * 2;
      y += node.height + GAP;
    }
  }

  // Stack ribbons in the vertical order of their other end: that avoids needless
  // crossings when leaving the same node.
  for (const node of all) {
    node.outgoing.sort((a, b) => a.to.y - b.to.y);
    let ySource = node.y;
    for (const ribbon of node.outgoing) {
      ribbon.height = ribbon.amountCents * scale;
      ribbon.ySource = ySource;
      ySource += ribbon.height;
    }

    node.incoming.sort((a, b) => a.from.y - b.from.y);
    let yTarget = node.y;
    for (const ribbon of node.incoming) {
      ribbon.yTarget = yTarget;
      yTarget += ribbon.amountCents * scale;
    }
  }

  return { nodes: all, links: ribbons, height };
}

/** The ribbon: two symmetric Bézier curves, closed into a filled path. */
function ribbonPath(link: LaidOutLink): string {
  const x0 = link.from.x + NODE_WIDTH;
  const x1 = link.to.x;
  const xm = (x0 + x1) / 2;
  const topStart = link.ySource;
  const topEnd = link.yTarget;
  const bottomStart = link.ySource + link.height;
  const bottomEnd = link.yTarget + link.height;

  return `M${x0},${topStart}C${xm},${topStart} ${xm},${topEnd} ${x1},${topEnd}L${x1},${bottomEnd}C${xm},${bottomEnd} ${xm},${bottomStart} ${x0},${bottomStart}Z`;
}

/**
 * The header badges.
 *
 * At the root, the month's balance sheet. Inside a category, "savings" makes no sense
 * anymore: the question becomes how a total is split, and the category's total is
 * enough — its name is already in the breadcrumb.
 */
function legendOf(flow: CashFlow): [string, number, string][] {
  if (flow.summary) {
    const { incomeCents, expenseCents, savingsCents } = flow.summary;
    return [
      ['Income', incomeCents, GROUP_COLOR.income],
      ['Expenses', expenseCents, GROUP_COLOR.expense],
      [savingsCents < 0 ? 'Drawn from savings' : 'Savings', savingsCents, GROUP_COLOR.savings],
    ];
  }

  const pivot = flow.nodes.find((node) => node.group === 'pivot');
  return pivot ? [[pivot.label, pivot.amountCents, nodeColor(pivot, 0)]] : [];
}

/** The summary read by a screen reader, to which the geometry says nothing. */
function describe(flow: CashFlow): string {
  if (flow.summary) {
    const { incomeCents, expenseCents } = flow.summary;
    return `Cash flow: ${formatCents(incomeCents)} received, ${formatCents(expenseCents)} spent.`;
  }

  const pivot = flow.nodes.find((node) => node.group === 'pivot');
  const branches = flow.nodes.length - 1;
  return `Breakdown of ${pivot?.label ?? 'this category'}: ${formatCents(pivot?.amountCents ?? 0)} across ${branches} categor${branches === 1 ? 'y' : 'ies'}.`;
}

/**
 * The width of the container, in CSS pixels.
 *
 * Zero until something is measured: the diagram waits rather than drawing itself at a
 * guessed width then jumping to the right one.
 */
function useContainerWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.round(entry?.contentRect.width ?? 0));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, width];
}

export function CashFlowSankey({
  flow,
  onOpen,
}: {
  flow: CashFlow;
  /** Called when an expandable node is clicked; without it, the diagram is inert. */
  onOpen?: (nodeId: string) => void;
}) {
  const [containerRef, measured] = useContainerWidth();
  const drawWidth = Math.max(measured, MIN_WIDTH);
  const { nodes, links, height } = useMemo(() => layout(flow, drawWidth), [flow, drawWidth]);
  const ranks = useMemo(() => shadeRanks(flow.nodes), [flow.nodes]);
  const colorOf = (node: CashFlowNode): string => nodeColor(node, ranks.get(node.id) ?? 0);
  const [activeLink, setActiveLink] = useState<number | null>(null);
  const [activeNode, setActiveNode] = useState<string | null>(null);

  if (links.length === 0) {
    return (
      <Empty className="h-64">
        <EmptyHeader>
          <EmptyTitle>No activity</EmptyTitle>
          <EmptyDescription>Nothing moved over the selected period.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  /** The pivot cannot be expanded: we are already there. */
  const canOpen = (node: LaidOutNode): boolean =>
    Boolean(onOpen) && node.hasChildren && node.group !== 'pivot';

  /**
   * The category name, trimmed to its share of the margin.
   *
   * Without this, "Subscriptions and online services" ran out of the card on a phone:
   * nothing clips SVG text, it simply overflows. `reserve` keeps room for the chevron
   * and, on a single line, for the amount.
   */
  const labelOf = (node: LaidOutNode, reserve = 0): string =>
    truncate(node.label, node.labelSpace - (canOpen(node) ? 10 : 0) - reserve);

  const linkOpacity = (link: LaidOutLink): number => {
    if (activeLink !== null) {
      return link.index === activeLink ? 0.8 : 0.1;
    }
    if (activeNode) {
      return link.from.id === activeNode || link.to.id === activeNode ? 0.7 : 0.1;
    }
    return 0.45;
  };

  const isDimmed = (node: LaidOutNode): boolean => {
    if (!activeNode || node.id === activeNode) {
      return false;
    }
    return ![...node.incoming, ...node.outgoing].some(
      (link) => link.from.id === activeNode || link.to.id === activeNode,
    );
  };

  const hovered = activeLink !== null ? links[activeLink] : undefined;
  const tooltip = hovered
    ? {
        // Bounded to the quarters of the card: centred on an edge ribbon, the bubble
        // left the frame and got clipped.
        left: clamp((((hovered.from.x + NODE_WIDTH + hovered.to.x) / 2) * 100) / drawWidth, 25, 75),
        top: (((hovered.ySource + hovered.yTarget) / 2 + hovered.height / 2) * 100) / height,
        share: (hovered.amountCents / Math.max(hovered.from.amountCents, 1)) * 100,
      }
    : undefined;

  return (
    <div ref={containerRef} className="relative">
      <dl className="mb-4 flex flex-wrap gap-x-6 gap-y-2">
        {legendOf(flow).map(([label, cents, color]) => (
          <div key={label} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-[2px]"
              style={{ background: color }}
            />
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="font-medium text-sm tabular-nums">
              {formatCents(Math.abs(cents), { signed: false })}
            </dd>
          </div>
        ))}
      </dl>

      <div className="relative">
        {/* The drawing never goes below {@link MIN_WIDTH}: on an even narrower screen,
            it scrolls here rather than squashing. The box holds its height before the
            measurement, so that nothing jumps on arrival. */}
        <div className="overflow-x-auto" style={{ minHeight: height }}>
          {measured > 0 && (
            <svg
              viewBox={`0 0 ${drawWidth} ${height}`}
              width={drawWidth}
              height={height}
              className="block"
              role="img"
              aria-label={describe(flow)}
            >
              <defs>
                {links.map((link) => (
                  <linearGradient
                    key={link.index}
                    id={`cf-${link.index}`}
                    x1="0"
                    x2="1"
                    y1="0"
                    y2="0"
                  >
                    <stop offset="0%" stopColor={colorOf(link.from)} />
                    <stop offset="100%" stopColor={colorOf(link.to)} />
                  </linearGradient>
                ))}
              </defs>

              <g>
                {links.map((link) => (
                  // biome-ignore lint/a11y/useSemanticElements: SVG has no <button> element, and this widget can be activated.
                  <path
                    key={link.index}
                    d={ribbonPath(link)}
                    fill={`url(#cf-${link.index})`}
                    fillOpacity={linkOpacity(link)}
                    role="button"
                    tabIndex={0}
                    className="cursor-pointer outline-none transition-[fill-opacity] focus-visible:stroke-ring focus-visible:stroke-2"
                    aria-label={`${link.from.label} to ${link.to.label}, ${formatCents(link.amountCents)}`}
                    // Without a mouse there is no hover: a tap pins the ribbon, and
                    // tapping again releases it.
                    onClick={() =>
                      setActiveLink((current) => (current === link.index ? null : link.index))
                    }
                    onMouseEnter={() => setActiveLink(link.index)}
                    onMouseLeave={() => setActiveLink(null)}
                    onFocus={() => setActiveLink(link.index)}
                    onBlur={() => setActiveLink(null)}
                  />
                ))}
              </g>

              <g>
                {nodes.map((node) => (
                  // biome-ignore lint/a11y/useSemanticElements: SVG has no <button> element, and this widget can be focused.
                  <g
                    key={node.id}
                    role="button"
                    tabIndex={0}
                    aria-label={
                      canOpen(node)
                        ? `${node.label}, ${formatCents(node.amountCents)} — open the details`
                        : `${node.label}, ${formatCents(node.amountCents)}`
                    }
                    className={cn(
                      'outline-none transition-opacity',
                      canOpen(node) ? 'cursor-pointer' : 'cursor-default',
                    )}
                    opacity={isDimmed(node) ? 0.25 : 1}
                    onMouseEnter={() => setActiveNode(node.id)}
                    onMouseLeave={() => setActiveNode(null)}
                    onFocus={() => setActiveNode(node.id)}
                    onBlur={() => setActiveNode(null)}
                    onClick={() => canOpen(node) && onOpen?.(node.id)}
                    onKeyDown={(event) => {
                      if (canOpen(node) && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        onOpen?.(node.id);
                      }
                    }}
                  >
                    <rect
                      x={node.x}
                      y={node.y}
                      width={NODE_WIDTH}
                      height={Math.max(node.height, 2)}
                      rx={2}
                      fill={colorOf(node)}
                    />
                    {/* The pivot carries no label: its total is already in the card
                        header. */}
                    {node.group !== 'pivot' && node.height >= TWO_LINE_HEIGHT && (
                      <>
                        <text
                          x={node.isLast ? node.x + NODE_WIDTH + 12 : node.x - 12}
                          y={node.y + node.height / 2 - 3}
                          textAnchor={node.isLast ? 'start' : 'end'}
                          className="fill-muted-foreground text-[11px]"
                        >
                          {labelOf(node)}
                          {canOpen(node) && <tspan> ›</tspan>}
                        </text>
                        <text
                          x={node.isLast ? node.x + NODE_WIDTH + 12 : node.x - 12}
                          y={node.y + node.height / 2 + 11}
                          textAnchor={node.isLast ? 'start' : 'end'}
                          className="fill-foreground font-medium text-[11.5px] tabular-nums"
                        >
                          {formatCents(node.amountCents)}
                        </text>
                      </>
                    )}
                    {node.group !== 'pivot' && node.height < TWO_LINE_HEIGHT && (
                      <text
                        x={node.isLast ? node.x + NODE_WIDTH + 12 : node.x - 12}
                        y={node.y + node.height / 2 + 4}
                        textAnchor={node.isLast ? 'start' : 'end'}
                        className="fill-muted-foreground text-[11px]"
                      >
                        {labelOf(node, formatCents(node.amountCents).length * CHAR_WIDTH + 6)}{' '}
                        <tspan className="fill-foreground font-medium tabular-nums">
                          {formatCents(node.amountCents)}
                        </tspan>
                        {canOpen(node) && <tspan> ›</tspan>}
                      </text>
                    )}
                  </g>
                ))}
              </g>
            </svg>
          )}
        </div>

        {hovered && tooltip && (
          <div
            role="status"
            className="pointer-events-none absolute z-10 min-w-40 max-w-[70%] -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-popover px-3 py-2 text-popover-foreground shadow-md"
            style={{ left: `${tooltip.left}%`, top: `${tooltip.top}%` }}
          >
            <p className="font-medium text-base tabular-nums">{formatCents(hovered.amountCents)}</p>
            <p className="text-muted-foreground text-xs">
              {tooltip.share.toFixed(1)}% of {hovered.from.label}
            </p>
            <p className="mt-1 font-medium text-sm">
              <span aria-hidden="true">→</span> {hovered.to.label}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
