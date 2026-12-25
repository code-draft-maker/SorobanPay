import { describe, expect, it } from '@jest/globals';

interface PageItem {
  id: string;
  createdAt: string;
}

interface PageResponse {
  data: PageItem[];
  pagination: {
    nextCursor: string | null;
    hasMore: boolean;
  };
}

function paginateItems(
  items: PageItem[],
  cursor: string | null,
  limit: number,
): PageResponse {
  if (limit <= 0) {
    throw new Error('limit must be positive');
  }
  const startIndex = cursor
    ? items.findIndex((item) => item.id === cursor) + 1
    : 0;
  if (cursor && startIndex === 0) {
    return { data: [], pagination: { nextCursor: null, hasMore: false } };
  }
  const slice = items.slice(startIndex, startIndex + limit);
  const hasMore = startIndex + slice.length < items.length;
  const nextCursor = hasMore ? slice[slice.length - 1].id : null;
  return {
    data: slice,
    pagination: { nextCursor, hasMore },
  };
}

describe('Merchant API pagination contract', () => {
  const records: PageItem[] = [
    { id: 'pay_103', createdAt: '2026-12-18T12:05:00Z' },
    { id: 'pay_102', createdAt: '2026-12-18T12:00:00Z' },
    { id: 'pay_101', createdAt: '2026-12-18T11:55:00Z' },
  ];

  it('traverses next-page and terminates on empty-page', () => {
    const page1 = paginateItems(records, null, 2);
    expect(page1.data.map((r) => r.id)).toEqual(['pay_103', 'pay_102']);
    expect(page1.pagination).toEqual({ nextCursor: 'pay_102', hasMore: true });

    const page2 = paginateItems(records, page1.pagination.nextCursor, 2);
    expect(page2.data.map((r) => r.id)).toEqual(['pay_101']);
    expect(page2.pagination).toEqual({ nextCursor: null, hasMore: false });

    const empty = paginateItems(records, 'pay_101', 2);
    expect(empty.data).toEqual([]);
    expect(empty.pagination).toEqual({ nextCursor: null, hasMore: false });
  });

  it('resumes from persisted cursor on restart without skipping records', () => {
    const checkpoint = 'pay_102';
    const resumed = paginateItems(records, checkpoint, 2);
    expect(resumed.data.map((r) => r.id)).toEqual(['pay_101']);
    expect(resumed.pagination.hasMore).toBe(false);
  });

  it('rejects non-positive limit', () => {
    expect(() => paginateItems(records, null, 0)).toThrow('limit must be positive');
  });
});
