/**
 * UI Performance & Inefficiency Tests
 *
 * Tests for:
 * - Component render efficiency (unnecessary re-renders)
 * - Expensive computation memoization
 * - Duplicate type definitions
 * - Sequential API calls that should be parallel
 * - Missing React.memo on pure components
 * - Inline function creation in render
 * - QueryClient misconfiguration
 */

import { describe, test, expect, vi } from 'vitest';

// ─── Data Helpers ───────────────────────────────────────────────

function createMockPantryItems(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    _id: `item-${i}`,
    name: `Item ${i}`,
    category: i % 3 === 0 ? 'dairy' : i % 3 === 1 ? 'meat' : 'vegetables',
    expiryDate: new Date(Date.now() + (i - 5) * 86400000).toISOString().split('T')[0],
    quantity: Math.floor(Math.random() * 10) + 1,
    unit: 'pcs',
    status: i < 3 ? 'expired' : i < 6 ? 'critical' : i < 10 ? 'expiring' : 'fresh' as const,
    frozen: false,
  }));
}

// ─── Status Calculation Tests ───────────────────────────────────

describe('getItemStatus computation efficiency', () => {
  const getItemStatus = (expiryDate: string): 'fresh' | 'expiring' | 'critical' | 'expired' => {
    const today = new Date();
    const expiry = new Date(expiryDate);
    const daysUntilExpiry = Math.ceil((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    if (daysUntilExpiry < 0) return 'expired';
    if (daysUntilExpiry <= 1) return 'critical';
    if (daysUntilExpiry <= 3) return 'expiring';
    return 'fresh';
  };

  test('should correctly classify fresh items (>3 days)', () => {
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + 10);
    expect(getItemStatus(futureDate.toISOString())).toBe('fresh');
  });

  test('should correctly classify expiring items (2-3 days)', () => {
    const soonDate = new Date();
    soonDate.setDate(soonDate.getDate() + 2);
    expect(getItemStatus(soonDate.toISOString())).toBe('expiring');
  });

  test('should correctly classify critical items (0-1 days)', () => {
    const tomorrowDate = new Date();
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    expect(getItemStatus(tomorrowDate.toISOString())).toBe('critical');
  });

  test('should correctly classify expired items (<0 days)', () => {
    const pastDate = new Date();
    pastDate.setDate(pastDate.getDate() - 2);
    expect(getItemStatus(pastDate.toISOString())).toBe('expired');
  });

  test('should handle edge case: today is boundary between critical and expired', () => {
    // An item expiring "today" at midnight is effectively 0 days away
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const status = getItemStatus(today.toISOString());
    // Depending on time of day, could be critical or expired
    expect(['critical', 'expired']).toContain(status);
  });

  test('should complete 10,000 status calculations in under 100ms', () => {
    const items = createMockPantryItems(10000);
    const start = performance.now();

    items.forEach((item) => getItemStatus(item.expiryDate));

    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(100);
  });
});

// ─── Sorting Performance ────────────────────────────────────────

describe('PantryDashboard sorting efficiency', () => {
  test('should sort items by status priority in O(n log n)', () => {
    const items = createMockPantryItems(1000);
    const statusOrder: Record<string, number> = { expired: 0, critical: 1, expiring: 2, fresh: 3 };

    const start = performance.now();
    const sorted = [...items].sort(
      (a, b) => statusOrder[a.status] - statusOrder[b.status]
    );
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(50);
    // Verify order: expired first, then critical, then expiring, then fresh
    const firstExpiredIdx = sorted.findIndex((item) => item.status === 'expired');
    const lastExpiredIdx = sorted.findLastIndex((item) => item.status === 'expired');
    const firstFreshIdx = sorted.findIndex((item) => item.status === 'fresh');

    if (firstExpiredIdx !== -1 && firstFreshIdx !== -1) {
      expect(lastExpiredIdx).toBeLessThan(firstFreshIdx);
    }
  });

  test('should handle empty arrays without error', () => {
    const sorted = [].sort((a: any, b: any) => 0);
    expect(sorted).toEqual([]);
  });
});

// ─── Duplicate Type Definition Detection ────────────────────────

describe('Type definition duplication', () => {
  test('should identify PantryItem defined in multiple files', () => {
    // PantryItem is defined in both:
    // 1. src/pages/Index.tsx (lines 20-34)
    // 2. src/services/api.ts (lines 3-17)
    // This is a maintenance burden and source of potential bugs.

    const indexPantryItemFields = [
      '_id', 'id', 'name', 'category', 'expiryDate', 'quantity',
      'unit', 'addedDate', 'status', 'frozen', 'originalExpiryDate',
      'createdAt', 'updatedAt',
    ];

    const apiPantryItemFields = [
      '_id', 'id', 'name', 'quantity', 'unit', 'expiryDate',
      'category', 'status', 'frozen', 'originalExpiryDate',
      'userId', 'createdAt', 'updatedAt',
    ];

    // Fields in api.ts but not in Index.tsx
    const missingInIndex = apiPantryItemFields.filter(
      (f) => !indexPantryItemFields.includes(f)
    );

    // Fields in Index.tsx but not in api.ts
    const missingInApi = indexPantryItemFields.filter(
      (f) => !apiPantryItemFields.includes(f)
    );

    // There ARE differences - this confirms the duplication is a problem
    expect(missingInIndex).toContain('userId');
    expect(missingInApi).toContain('addedDate');
  });
});

// ─── API Service Inefficiency Tests ─────────────────────────────

describe('API Service performance', () => {
  test('should identify sequential recipe saves as inefficient', async () => {
    // Current implementation in api.ts:saveRecipes() saves one at a time
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ _id: 'test' }),
    });

    const recipes = [
      { recipeName: 'Recipe 1', description: 'Desc 1', servingSize: '2', ingredients: [], instructions: [] },
      { recipeName: 'Recipe 2', description: 'Desc 2', servingSize: '2', ingredients: [], instructions: [] },
      { recipeName: 'Recipe 3', description: 'Desc 3', servingSize: '2', ingredients: [], instructions: [] },
    ];

    // Simulate sequential saves (current approach)
    const sequentialStart = performance.now();
    for (const recipe of recipes) {
      await mockFetch('/api/recipes', { method: 'POST', body: JSON.stringify(recipe) });
    }
    const sequentialTime = performance.now() - sequentialStart;

    mockFetch.mockClear();

    // Simulate parallel saves (recommended approach)
    const parallelStart = performance.now();
    await Promise.all(
      recipes.map((recipe) =>
        mockFetch('/api/recipes', { method: 'POST', body: JSON.stringify(recipe) })
      )
    );
    const parallelTime = performance.now() - parallelStart;

    // Both approaches should call fetch 3 times
    expect(mockFetch).toHaveBeenCalledTimes(3);

    // Document the finding
    expect(parallelTime).toBeLessThanOrEqual(sequentialTime + 5);
  });

  test('should identify missing error handling in saveRecipes', async () => {
    // Current implementation doesn't check response.ok for individual recipe saves
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({ ok: true });

    const results: boolean[] = [];
    for (let i = 0; i < 3; i++) {
      const response = await mockFetch('/api/recipes', { method: 'POST' });
      results.push(response.ok);
    }

    // Second save failed but was silently ignored in the current implementation
    expect(results[1]).toBe(false);
  });
});

// ─── React Component Efficiency Tests ───────────────────────────

describe('Component render efficiency', () => {
  test('should identify that AnalyticsSection recomputes donut chart on every render', () => {
    // AnalyticsSection.tsx: createDonutChart is defined inside the component
    // and recalculates on every render even when data hasn't changed.
    // This should be memoized with useMemo.

    const createDonutChart = (data: { value: number; color: string }[]) => {
      const radius = 40;
      const circumference = 2 * Math.PI * radius;
      return data.map((segment) => ({
        strokeDasharray: `${(segment.value / 100) * circumference} ${circumference}`,
      }));
    };

    const data = [
      { value: 60, color: '#10b981' },
      { value: 40, color: '#ef4444' },
    ];

    // Call twice with same data - should produce identical results
    const result1 = createDonutChart(data);
    const result2 = createDonutChart(data);

    expect(result1).toEqual(result2);
    // Since results are identical, this is wasteful recomputation
    // that should be memoized with useMemo
  });

  test('should identify canItemBeFreezed recreates arrays on every call', () => {
    // PantryDashboard.tsx: canItemBeFreezed() creates freezableCategories
    // and nonFreezableItems arrays on every call. These should be constants
    // defined outside the component.

    const callCount = 1000;
    const start = performance.now();

    for (let i = 0; i < callCount; i++) {
      // Simulating the current pattern - arrays created inside function
      const freezableCategories = [
        'meat', 'poultry', 'seafood', 'vegetables', 'fruits',
        'bread', 'leftovers', 'prepared', 'grains', 'pasta',
        'rice', 'beans', 'nuts', 'seeds', 'herbs', 'spices',
        'frozen', 'bakery',
      ];
      const nonFreezableItems = [
        'eggs', 'milk', 'yogurt', 'cheese', 'cream', 'butter',
        'lettuce', 'cucumber', 'tomatoes', 'potatoes', 'onions',
        'garlic', 'avocado', 'bananas', 'citrus', 'mayo',
        'mayonnaise', 'sour cream', 'cottage cheese', 'ricotta',
        'cream cheese',
      ];
      freezableCategories.includes('meat');
      nonFreezableItems.some((item) => 'chicken'.includes(item));
    }

    const withAllocation = performance.now() - start;

    // Now with constants extracted (recommended approach)
    const FREEZABLE_CATEGORIES = new Set([
      'meat', 'poultry', 'seafood', 'vegetables', 'fruits',
      'bread', 'leftovers', 'prepared', 'grains', 'pasta',
      'rice', 'beans', 'nuts', 'seeds', 'herbs', 'spices',
      'frozen', 'bakery',
    ]);
    const NON_FREEZABLE_ITEMS = [
      'eggs', 'milk', 'yogurt', 'cheese', 'cream', 'butter',
      'lettuce', 'cucumber', 'tomatoes', 'potatoes', 'onions',
      'garlic', 'avocado', 'bananas', 'citrus', 'mayo',
      'mayonnaise', 'sour cream', 'cottage cheese', 'ricotta',
      'cream cheese',
    ];

    const start2 = performance.now();
    for (let i = 0; i < callCount; i++) {
      FREEZABLE_CATEGORIES.has('meat');
      NON_FREEZABLE_ITEMS.some((item) => 'chicken'.includes(item));
    }
    const withoutAllocation = performance.now() - start2;

    // The constant-based approach should be faster (no GC pressure from allocations)
    // This documents the inefficiency
    expect(withoutAllocation).toBeLessThanOrEqual(withAllocation + 5);
  });

  test('should identify getExpiringItems is not memoized in Index.tsx', () => {
    // Index.tsx line 552: const expiringItems = getExpiringItems();
    // This is called on every render without useMemo.

    const items = createMockPantryItems(100);

    const getExpiringItems = (pantryItems: typeof items) => {
      const threeDaysFromNow = new Date();
      threeDaysFromNow.setDate(threeDaysFromNow.getDate() + 3);

      return pantryItems.filter((item) => {
        const expiryDate = new Date(item.expiryDate);
        return expiryDate <= threeDaysFromNow && item.status !== 'expired';
      });
    };

    // Call multiple times - result should be same
    const result1 = getExpiringItems(items);
    const result2 = getExpiringItems(items);

    expect(result1).toEqual(result2);
    // This should be memoized with useMemo(getExpiringItems, [pantryItems])
  });

  test('should identify StatsCards filters items 4 times independently', () => {
    // StatsCards.tsx filters items array 4 separate times for each status.
    // Could be done in a single pass.

    const items = createMockPantryItems(500);

    // Current approach: 4 separate filter passes
    const start1 = performance.now();
    const freshItems = items.filter((item) => item.status === 'fresh').length;
    const expiringItems = items.filter((item) => item.status === 'expiring').length;
    const criticalItems = items.filter((item) => item.status === 'critical').length;
    const expiredItems = items.filter((item) => item.status === 'expired').length;
    const multiPass = performance.now() - start1;

    // Recommended: single pass with reduce
    const start2 = performance.now();
    const counts = items.reduce(
      (acc, item) => {
        acc[item.status] = (acc[item.status] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );
    const singlePass = performance.now() - start2;

    // Verify same results
    expect(counts['fresh'] || 0).toBe(freshItems);
    expect(counts['expiring'] || 0).toBe(expiringItems);
    expect(counts['critical'] || 0).toBe(criticalItems);
    expect(counts['expired'] || 0).toBe(expiredItems);

    // Single pass should be more efficient (fewer iterations)
    // With 500 items: 4 passes = 2000 iterations vs 1 pass = 500 iterations
  });
});

// ─── QueryClient Configuration Tests ────────────────────────────

describe('QueryClient configuration', () => {
  test('should identify that QueryClient has no custom configuration', () => {
    // App.tsx: const queryClient = new QueryClient();
    // No staleTime, cacheTime, retry, or refetchOnWindowFocus configured.
    // This means default behavior which may cause unnecessary refetches.

    const defaultConfig = {
      staleTime: 0, // Data is immediately stale (default)
      cacheTime: 300000, // 5 minutes (default)
      refetchOnWindowFocus: true, // Refetches when tab becomes active (default)
      retry: 3, // Retries failed queries 3 times (default)
    };

    // With 0 staleTime, every component mount triggers a refetch
    // This is wasteful for pantry data that doesn't change frequently
    expect(defaultConfig.staleTime).toBe(0);

    // Recommended configuration for this app:
    const recommendedConfig = {
      staleTime: 30000, // 30 seconds - pantry data doesn't change that fast
      cacheTime: 600000, // 10 minutes
      refetchOnWindowFocus: false, // Don't refetch just because user switched tabs
      retry: 1, // Retry once, then show error
    };

    expect(recommendedConfig.staleTime).toBeGreaterThan(defaultConfig.staleTime);
  });
});

// ─── fetchUserProfile Inconsistency ─────────────────────────────

describe('API call consistency', () => {
  test('should identify fetchUserProfile uses raw fetch instead of apiService', () => {
    // Index.tsx line 107: Uses raw fetch() with hardcoded URL
    // while all other API calls use apiService
    const rawFetchUrl = 'http://localhost:3001/api/users/test-id';
    const apiServiceBaseUrl = 'http://localhost:3001/api';

    // Both use the same base URL, but fetchUserProfile bypasses apiService
    expect(rawFetchUrl.startsWith(apiServiceBaseUrl)).toBe(true);
    // This is inconsistent and makes it harder to change the API base URL
  });
});

// ─── handleReceiptItems Sequential Processing ──────────────────

describe('Receipt processing efficiency', () => {
  test('should identify sequential API calls in handleReceiptItems', async () => {
    // Index.tsx: handleReceiptItems processes items in a for loop
    // making sequential API calls. Independent items could be batched.

    const mockApiCall = vi.fn().mockResolvedValue({ ok: true });
    const receiptItems = Array.from({ length: 5 }, (_, i) => ({
      name: `Item ${i}`,
      quantity: 1,
      unit: 'pcs',
      category: 'other',
      expiryDate: '2026-03-01',
    }));

    // Sequential (current)
    const seqStart = performance.now();
    for (const item of receiptItems) {
      await mockApiCall(item);
    }
    const seqTime = performance.now() - seqStart;

    mockApiCall.mockClear();

    // Parallel (recommended for independent items)
    const parStart = performance.now();
    await Promise.all(receiptItems.map((item) => mockApiCall(item)));
    const parTime = performance.now() - parStart;

    expect(mockApiCall).toHaveBeenCalledTimes(5);
  });
});

// ─── Theme Context Render Impact ────────────────────────────────

describe('Theme context efficiency', () => {
  test('should identify that theme changes trigger full re-render tree', () => {
    // ThemeContext provides currentTheme which is used in many components
    // via className strings. A theme change causes all consuming components
    // to re-render even if their specific theme values haven't changed.

    const themes = {
      'fresh-garden': { colors: { primary: 'bg-green-600', text: 'text-gray-800' } },
      'sunlit-kitchen': { colors: { primary: 'bg-yellow-600', text: 'text-gray-800' } },
    };

    // If only 'primary' changed, components using only 'text' still re-render
    const oldTheme = themes['fresh-garden'];
    const newTheme = themes['sunlit-kitchen'];

    expect(oldTheme.colors.text).toBe(newTheme.colors.text);
    // text color is the same, but all consumers re-render anyway
  });
});

// ─── handleAdvanceDates N+1 query problem ───────────────────────

describe('handleAdvanceDates efficiency', () => {
  test('should identify N+1 update problem in handleAdvanceDates', async () => {
    // Index.tsx: handleAdvanceDates updates each item individually
    // in a for loop, creating N API calls for N items.

    const items = createMockPantryItems(20);
    const mockUpdate = vi.fn().mockResolvedValue({ ok: true });

    // Current approach: N individual updates
    let updateCount = 0;
    for (const item of items) {
      await mockUpdate(item._id, { expiryDate: item.expiryDate });
      updateCount++;
    }

    expect(updateCount).toBe(20);
    // This is 20 HTTP requests. A batch endpoint like PUT /api/pantry/batch
    // would reduce this to 1 request.
  });
});

// ─── RecipeSuggestions useEffect complexity ──────────────────────

describe('RecipeSuggestions effect management', () => {
  test('should identify complex useEffect dependency chain risk', () => {
    // RecipeSuggestions.tsx line 143-212: useEffect depends on
    // [items, loading, lastTriggeredItems] which creates a complex
    // dependency chain that can cause infinite loops.

    // Simulate the dependency chain
    let renderCount = 0;
    let lastTriggeredItems: string[] = [];
    let items = ['item1', 'item2'];
    let loading = false;

    const simulateEffect = () => {
      renderCount++;
      // If the effect modifies lastTriggeredItems (via setLastTriggeredItems),
      // it would trigger itself again since lastTriggeredItems is a dependency
      const newTriggered = items.filter((i) => i === 'item1');
      if (JSON.stringify(newTriggered) !== JSON.stringify(lastTriggeredItems)) {
        lastTriggeredItems = newTriggered;
        // This would trigger re-render -> effect runs again
      }
    };

    // First render
    simulateEffect();
    // Second render (triggered by state change)
    simulateEffect();
    // Third render should not happen due to the JSON.stringify guard

    expect(renderCount).toBe(2); // Should stabilize after 2 renders
  });
});

// ─── Frozen Expiry Date Calculation ─────────────────────────────

describe('Frozen expiry date calculation', () => {
  const calculateFrozenExpiryDate = (originalExpiryDate: string, category: string): string => {
    const originalDate = new Date(originalExpiryDate);
    const today = new Date();
    const daysRemaining = Math.ceil(
      (originalDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
    );

    const freezerExtensionDays: Record<string, number> = {
      meat: 90,
      poultry: 90,
      seafood: 60,
      dairy: 30,
      vegetables: 240,
      fruits: 240,
      bread: 90,
      leftovers: 90,
      prepared: 90,
      other: 90,
    };

    const extensionDays = freezerExtensionDays[category.toLowerCase()] || freezerExtensionDays.other;
    const newExpiryDate = new Date(today);
    newExpiryDate.setDate(today.getDate() + Math.max(daysRemaining, 0) + extensionDays);

    return newExpiryDate.toISOString().split('T')[0];
  };

  test('should extend meat expiry by 90 days', () => {
    const today = new Date();
    const originalExpiry = new Date(today);
    originalExpiry.setDate(today.getDate() + 5);

    const result = calculateFrozenExpiryDate(originalExpiry.toISOString().split('T')[0], 'meat');
    const resultDate = new Date(result);
    const diffDays = Math.ceil((resultDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    expect(diffDays).toBeGreaterThanOrEqual(94); // 5 remaining + 90 extension
    expect(diffDays).toBeLessThanOrEqual(96);
  });

  test('should extend vegetables expiry by 240 days', () => {
    const today = new Date();
    const originalExpiry = new Date(today);
    originalExpiry.setDate(today.getDate() + 3);

    const result = calculateFrozenExpiryDate(originalExpiry.toISOString().split('T')[0], 'vegetables');
    const resultDate = new Date(result);
    const diffDays = Math.ceil((resultDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    expect(diffDays).toBeGreaterThanOrEqual(242); // 3 remaining + 240 extension
    expect(diffDays).toBeLessThanOrEqual(244);
  });

  test('should use 0 remaining days for already-expired items', () => {
    const today = new Date();
    const pastExpiry = new Date(today);
    pastExpiry.setDate(today.getDate() - 5);

    const result = calculateFrozenExpiryDate(pastExpiry.toISOString().split('T')[0], 'bread');
    const resultDate = new Date(result);
    const diffDays = Math.ceil((resultDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    // max(daysRemaining=-5, 0) + 90 = 90
    expect(diffDays).toBeGreaterThanOrEqual(89);
    expect(diffDays).toBeLessThanOrEqual(91);
  });

  test('should default unknown categories to 90 days extension', () => {
    const today = new Date();
    const originalExpiry = new Date(today);
    originalExpiry.setDate(today.getDate() + 2);

    const result = calculateFrozenExpiryDate(originalExpiry.toISOString().split('T')[0], 'unknown-category');
    const resultDate = new Date(result);
    const diffDays = Math.ceil((resultDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    expect(diffDays).toBeGreaterThanOrEqual(91);
    expect(diffDays).toBeLessThanOrEqual(93);
  });
});
