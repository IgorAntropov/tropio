import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type {
  NodeRequest,
  NodeResponse,
} from '@nestjs/platform-node';
import { DepartureOrders } from '../commerce/departure-orders.js';
import { DeparturePayments } from '../commerce/departure-payments.js';
import { LocalCheckoutPaymentAdapter } from '../commerce/local-checkout-payment-adapter.js';
import { BffProblem } from '../http/bff-problem.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import {
  travelCommandContext,
  travelReader,
} from '../travel/travel-command-context.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import { CatalogService } from './catalog.service.js';

@Controller()
export class CheckoutController {
  constructor(
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(DepartureOrders) private readonly orders: DepartureOrders,
    @Inject(DeparturePayments) private readonly payments: DeparturePayments,
    @Inject(LocalCheckoutPaymentAdapter) private readonly provider: LocalCheckoutPaymentAdapter,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Get('trips/:tripId/order')
  async current(@Param('tripId') tripId: string, @Req() request: NodeRequest, @Res() response: NodeResponse) {
    const buyer = await travelReader(request, this.identity);
    const id = await this.orders.latestPublishedOrder(buyer, travelUuid(tripId));
    response.status(200).json(id ? await this.payments.checkoutStatus(buyer, id) : null);
  }

  @Get('orders/:orderId')
  async order(@Param('orderId') orderId: string, @Req() request: NodeRequest) {
    const buyer = await travelReader(request, this.identity);
    return this.payments.checkoutStatus(buyer, travelUuid(orderId));
  }

  @Post('trips/:tripId/orders')
  @HttpCode(200)
  async reserve(@Param('tripId') tripId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    const id = travelUuid(tripId);
    const { publication_id, offer_revision_id, quantity } = fields(body, ['publication_id', 'offer_revision_id', 'quantity']);
    if (quantity !== 1) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const input = { publication_id: travelUuid(publication_id), offer_revision_id: travelUuid(offer_revision_id), quantity };
    const result = await this.orders.create(editor, id, key, input, (publicationId, offerRevisionId) =>
      this.catalog.checkoutVisible(id, publicationId, offerRevisionId, editor.userId));
    if ('code' in result) {
      if (result.code === 'ORDER_ALREADY_PENDING') {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      throw new BffProblem(result.code);
    }
    return this.payments.checkoutStatus(editor, result.id);
  }

  @Post('orders/:orderId/test-payment')
  @HttpCode(200)
  async pay(@Param('orderId') orderId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    fields(body, []);
    const id = travelUuid(orderId);
    const attempt = await this.payments.start(editor, id, key, true);
    if ('code' in attempt) {
      const current = await this.payments.checkoutStatus(editor, id);
      if (current.order.status === 'paid' || current.order.status === 'needs_reconciliation') {
        return current;
      }
      throw new BffProblem('ORDER_NOT_PAYABLE');
    }
    if (attempt.provider_state === 'pending') {
      await this.payments.receive(await this.provider.success(attempt.provider_request_key));
    }
    return this.payments.checkoutStatus(editor, id);
  }

  @Post('orders/:orderId/cancel')
  @HttpCode(200)
  async cancel(@Param('orderId') orderId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    fields(body, []);
    const order = await this.orders.cancel(editor, travelUuid(orderId), key, true);
    return this.payments.checkoutStatus(editor, order.id);
  }
}
