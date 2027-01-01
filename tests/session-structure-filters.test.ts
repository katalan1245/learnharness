import assert from "node:assert/strict";
import { it } from "node:test";
import { MAX_FILTER_SESSIONS, readStructureFilters, STRUCTURE_FILTERS_KEY, writeStructureFilters } from "../components/session-structure-filters";
import { DEFAULT_STRUCTURE_FILTERS } from "../components/session-structure-model";

const memory = () => {
	const data = new Map<string, string>();
	return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
};

it("a session without saved filters shows the default kinds", () => {
	assert.deepEqual([...readStructureFilters(memory(), "s1")].sort(), [...DEFAULT_STRUCTURE_FILTERS].sort());
	assert.deepEqual([...readStructureFilters(undefined, "s1")].sort(), [...DEFAULT_STRUCTURE_FILTERS].sort());
});

it("filters are remembered for each session separately", () => {
	const storage = memory();
	writeStructureFilters(storage, "s1", new Set(["prose", "question"]));
	writeStructureFilters(storage, "s2", new Set([]));
	assert.deepEqual([...readStructureFilters(storage, "s1")], ["prose", "question"]);
	assert.deepEqual([...readStructureFilters(storage, "s2")], [], "turning every kind off is remembered too");
	assert.deepEqual([...readStructureFilters(storage, "s3")].sort(), [...DEFAULT_STRUCTURE_FILTERS].sort());
});

it("only the most recently changed sessions are kept, and bad data reads as the default", () => {
	const storage = memory();
	for (let index = 0; index <= MAX_FILTER_SESSIONS; index++) writeStructureFilters(storage, `s${index}`, new Set(["demo"]));
	assert.deepEqual([...readStructureFilters(storage, "s0")].sort(), [...DEFAULT_STRUCTURE_FILTERS].sort(), "the oldest fell out");
	assert.deepEqual([...readStructureFilters(storage, `s${MAX_FILTER_SESSIONS}`)], ["demo"]);
	storage.data.set(STRUCTURE_FILTERS_KEY, "{not json");
	assert.deepEqual([...readStructureFilters(storage, "s1")].sort(), [...DEFAULT_STRUCTURE_FILTERS].sort());
	storage.data.set(STRUCTURE_FILTERS_KEY, JSON.stringify({ version: 1, sessions: [["s1", ["question", "bogus"]]] }));
	assert.deepEqual([...readStructureFilters(storage, "s1")], ["question"], "unknown kinds are dropped");
});

it("storage that refuses writes doesn't throw", () => {
	assert.doesNotThrow(() => writeStructureFilters({ getItem: () => null, setItem: () => { throw new Error("quota"); } }, "s", new Set()));
});
