export function emptyRatingSummary() {
  return { count: 0, average: 0 };
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

export function summarizeRatings(rows = []) {
  const count = rows.length;
  if (count === 0) return emptyRatingSummary();
  const total = rows.reduce((sum, row) => sum + Number(row.rating), 0);
  return { count, average: round1(total / count) };
}

export function formatRating(row) {
  if (!row) return null;
  return {
    rating: Number(row.rating),
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
  };
}

export function parseRatingPayload(body) {
  const raw = body && typeof body === 'object' ? body.rating : undefined;
  const rating =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : Number.NaN;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return { error: 'Pick a star rating from 1 to 5.' };
  }
  return { value: { rating } };
}
