import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  emptyRatingSummary,
  formatRating,
  parseRatingPayload,
  summarizeRatings,
} from '../server/ratings.js';

test('summarizeRatings averages each dimension and the overall score', () => {
  assert.deepEqual(summarizeRatings([]), emptyRatingSummary());
  assert.deepEqual(
    summarizeRatings([{ idea: 5, experience: 4, expectation: 4, excitement: 5 }]),
    {
      count: 1,
      averages: { idea: 5, experience: 4, expectation: 4, excitement: 5 },
      overall: 4.5,
    }
  );
  assert.deepEqual(
    summarizeRatings([
      { idea: 3, experience: 3, expectation: 3, excitement: 3 },
      { idea: 5, experience: 5, expectation: 5, excitement: 5 },
    ]),
    {
      count: 2,
      averages: { idea: 4, experience: 4, expectation: 4, excitement: 4 },
      overall: 4,
    }
  );
});

test('parseRatingPayload validates four integer scores from 1 to 5', () => {
  assert.deepEqual(parseRatingPayload({ idea: 5, experience: 4, expectation: 3, excitement: 2 }), {
    value: { idea: 5, experience: 4, expectation: 3, excitement: 2 },
  });
  assert.deepEqual(parseRatingPayload({ idea: '5', experience: '4', expectation: '3', excitement: '2' }), {
    value: { idea: 5, experience: 4, expectation: 3, excitement: 2 },
  });

  for (const body of [
    null,
    {},
    { idea: 5, experience: 4, expectation: 3 },
    { idea: 0, experience: 4, expectation: 3, excitement: 2 },
    { idea: 6, experience: 4, expectation: 3, excitement: 2 },
    { idea: 3.5, experience: 4, expectation: 3, excitement: 2 },
    { idea: true, experience: 4, expectation: 3, excitement: 2 },
    { idea: '', experience: 4, expectation: 3, excitement: 2 },
    { idea: null, experience: 4, expectation: 3, excitement: 2 },
    { idea: 'great', experience: 4, expectation: 3, excitement: 2 },
  ]) {
    assert.ok(parseRatingPayload(body).error, `expected an error for ${JSON.stringify(body)}`);
  }
});

test('formatRating maps database rows to camelCase', () => {
  assert.equal(formatRating(null), null);
  assert.deepEqual(
    formatRating({
      idea: '5',
      experience: 4,
      expectation: 4,
      excitement: '5',
      updated_at: '2026-12-18T10:00:00.000Z',
    }),
    {
      idea: 5,
      experience: 4,
      expectation: 4,
      excitement: 5,
      updatedAt: '2026-12-18T10:00:00.000Z',
    }
  );
});
