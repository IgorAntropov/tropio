export interface LocalCheckoutOptions {
  enabled?: boolean;
  worker?: boolean;
}

export const LOCAL_CHECKOUT_ENABLED = Symbol('local checkout enabled');
