/**
 * List prices the evaluations read cost at, in US dollars per million tokens, by model id: the one
 * place they are kept (docs/account-evaluation.md, "Where each arm's input goes"). The rounds run on
 * subscriptions, so a cost here is what the same tokens would cost at these prices, never a charge.
 * Typed here and not read from the model catalog, so a recorded round reads the same cost after a
 * price changes. GPT-6.2 Sol's higher price applies to a request past 272,000 input tokens, which no
 * crew evaluation case reaches.
 */
export type ListPrice = { input: number; output: number; cacheRead: number; cacheWrite: number };

export const LIST_PRICES: Readonly<Record<string, ListPrice>> = {
  "gpt-6.2-sol": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  // Cache writes at the 5-minute price; a report does not say how long a write was kept for.
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

/** What `usage` costs at `price`, in dollars. */
export function listCost(usage: ListPrice, price: ListPrice): number {
  return (
    (usage.input * price.input +
      usage.output * price.output +
      usage.cacheRead * price.cacheRead +
      usage.cacheWrite * price.cacheWrite) /
    1e6
  );
}
