import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  emptyRatingSummary,
  formatRating,
  parseRatingPayload,
  summarizeRatings,
} from '../server/ratings.js';

test('summarizeRatings averages star ratings to one decimal', () => {
  assert.deepEqual(summarizeRatings([]), emptyRatingSummary());
  assert.deepEqual(summarizeRatings([{ rating: 5 }]), { count: 1, average: 5 });
  assert.deepEqual(summarizeRatings([{ rating: '4' }, { rating: 5 }, { rating: 4 }]), {
    count: 3,
    average: 4.3,
  });
});

test('parseRatingPayload validates one integer star rating from 1 to 5', () => {
  assert.deepEqual(parseRatingPayload({ rating: 4 }), { value: { rating: 4 } });
  assert.deepEqual(parseRatingPayload({ rating: '5' }), { value: { rating: 5 } });

  for (const body of [
    null,
    {},
    { rating: 0 },
    { rating: 6 },
    { rating: 3.5 },
    { rating: true },
    { rating: '' },
    { rating: null },
    { rating: 'great' },
    { idea: 5, experience: 4, expectation: 4, excitement: 5 },
  ]) {
    assert.ok(parseRatingPayload(body).error, `expected an error for ${JSON.stringify(body)}`);
  }
});

test('formatRating maps database rows to camelCase', () => {
  assert.equal(formatRating(null), null);
  assert.deepEqual(formatRating({ rating: '5', updated_at: '2026-12-18T10:00:00.000Z' }), {
    rating: 5,
    updatedAt: '2026-12-18T10:00:00.000Z',
  });
});
