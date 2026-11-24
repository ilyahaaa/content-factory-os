type ZeroCostProvider = { id: string; execution: 'offline' | 'operator'; maxCost: 0 };

export function requireZeroCostProvider<T extends ZeroCostProvider>(
  available: readonly T[], requested: string, execution: ZeroCostProvider['execution'],
): T {
  const provider = available.find(candidate => candidate.id === requested);
  if (!provider || provider.execution !== execution || provider.maxCost !== 0) {
    throw new Error('The requested generation provider is unavailable under the zero-cost policy.');
  }
  return provider;
}
