/** Thrown when no route can be planned. */
export class RoutingError extends Error {
  constructor(
    message: string,
    public code: 'unknown-place' | 'no-route' | 'out-of-range' | 'unsupported-vehicle',
  ) {
    super(message);
  }
}

