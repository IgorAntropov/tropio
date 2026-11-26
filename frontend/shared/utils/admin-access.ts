export function ownerSessionHeaders(proof: unknown) {
  return typeof proof === 'string' && /^[\w-]{43}$/.test(proof)
    ? { cookie: `tropio_session=${proof}` }
    : undefined;
}

export function adminAccessProblem(status: number) {
  return status >= 500
    ? { statusCode: 503, statusMessage: 'Service unavailable' }
    : { statusCode: 404, statusMessage: 'Not found' };
}
