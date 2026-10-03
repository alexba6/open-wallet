import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'open-wallet:public';

/**
 * Exempts a route from the authentication guard.
 *
 * The guard is global: an unannotated route is protected by default. The opposite would
 * be dangerous — protection is not something one forgets to add, it is something one
 * explicitly chooses to remove.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
