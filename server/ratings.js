export const RATING_DIMENSIONS = ['idea', 'experience', 'expectation', 'excitement'];

export function emptyRatingSummary() {
  return {
    count: 0,
    averages: { idea: 0, experience: 0, expectation: 0, excitement: 0 },
    overall: 0,
  };
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

export function summarizeRatings(rows = []) {
  const count = rows.length;
  if (count === 0) return emptyRatingSummary();

  const averages = {};
  let total = 0;
  for (const dimension of RATING_DIMENSIONS) {
    const sum = rows.reduce((accumulator, row) => accumulator + Number(row[dimension] || 0), 0);
    averages[dimension] = round1(sum / count);
    total += sum;
  }

  return {
    count,
    averages,
    overall: round1(total / (count * RATING_DIMENSIONS.length)),
  };
}

export function formatRating(row) {
  if (!row) return null;
  return {
    idea: Number(row.idea),
    experience: Number(row.experience),
    expectation: Number(row.expectation),
    excitement: Number(row.excitement),
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
  };
}

export function parseRatingPayload(body) {
  const values = {};
  for (const dimension of RATING_DIMENSIONS) {
    const raw = body?.[dimension];
    const value =
      typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isInteger(value) || value < 1 || value > 5) {
      return {
        error: 'Rate all four areas — idea, experience, expectation and excitement — from 1 to 5.',
      };
    }
    values[dimension] = value;
  }
  return { value: values };
}
