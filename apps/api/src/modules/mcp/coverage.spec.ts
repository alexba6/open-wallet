import { contract } from '@open-wallet/contracts';
import { describe, expect, it } from 'vitest';
import { CompositeTools } from './composite-tools.js';
import { NOT_EXPOSED } from './coverage.js';
import type { McpToolDefinition } from './mcp-tool.js';
import { ReadTools } from './read-tools.js';
import { ReferentialTools } from './referential-tools.js';
import { WriteTools } from './write-tools.js';

/** Every procedure of the contract, as `namespace.procedure`. */
const PROCEDURES = Object.entries(contract).flatMap(([namespace, procedures]) =>
  Object.keys(procedures).map((name) => `${namespace}.${name}`),
);

/**
 * Tool definitions only touch their services when called: they can be listed without a
 * database, with dummy services.
 */
function allTools(): McpToolDefinition[] {
  const none = undefined as never;
  return [
    ...new ReadTools(
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
    ).definitions(),
    ...new WriteTools(none, none, none, none, none, none, none, none).definitions(),
    ...new CompositeTools(none, none, none, none, none, none, none).definitions(),
    ...new ReferentialTools(none, none, none).definitions(),
  ];
}

describe('Contract coverage by the MCP server', () => {
  const tools = allTools();
  const covered = new Map<string, string>();
  for (const tool of tools) {
    for (const procedure of tool.covers) {
      covered.set(procedure, tool.name);
    }
  }

  it('explicitly covers or excludes every procedure', () => {
    const undecided = PROCEDURES.filter((p) => !covered.has(p) && !(p in NOT_EXPOSED));
    expect(
      undecided,
      'Procedures with neither an MCP tool nor an exclusion in coverage.ts',
    ).toEqual([]);
  });

  it('does not exclude a procedure that a tool covers', () => {
    const both = [...covered.keys()].filter((p) => p in NOT_EXPOSED);
    expect(both).toEqual([]);
  });

  it('only references procedures that exist', () => {
    const known = new Set(PROCEDURES);
    const unknown = [...covered.keys(), ...Object.keys(NOT_EXPOSED)].filter((p) => !known.has(p));
    expect(unknown).toEqual([]);
  });

  it('gives every tool a unique name', () => {
    const names = tools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('never announces a writing tool as read-only', () => {
    const misflagged = tools
      .filter((tool) => tool.scope !== 'wallet:read' && tool.annotations.readOnlyHint !== false)
      .map((tool) => tool.name);
    expect(misflagged).toEqual([]);
  });

  it('marks every tool that deletes or merges as destructive', () => {
    const missing = tools
      .filter((tool) => /^(delete|remove|merge)_/.test(tool.name))
      .filter((tool) => tool.annotations.destructiveHint !== true)
      .map((tool) => tool.name);
    expect(missing).toEqual([]);
  });

  it('marks tools that only require read access as read-only', () => {
    const misflagged = tools
      .filter((tool) => tool.scope === 'wallet:read' && tool.annotations.readOnlyHint !== true)
      .map((tool) => tool.name);
    expect(misflagged).toEqual([]);
  });
});
