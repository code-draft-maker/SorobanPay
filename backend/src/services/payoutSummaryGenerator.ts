import prisma from '../lib/prisma';
import logger from '../lib/logger';
import { redactAddress } from '../lib/logger';

export class PayoutSummaryGenerator {
  async generateDailySummaries(date?: Date): Promise<void> {
    const targetDate = date || new Date();
    const startOfDay = new Date(Date.UTC(
      targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate(),
    ));
    const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);

    await this.generateSummaries(startOfDay, endOfDay, 'daily');
  }

  async generateWeeklySummaries(date?: Date): Promise<void> {
    const targetDate = date || new Date();
    const day = targetDate.getUTCDay(); // 0 = Sunday
    const startOfWeek = new Date(Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate() - day));

    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setUTCDate(startOfWeek.getUTCDate() + 7);

    await this.generateSummaries(startOfWeek, endOfWeek, 'weekly');
  }

  private async generateSummaries(
    startDate: Date,
    endDate: Date,
    type: 'daily' | 'weekly'
  ): Promise<void> {
    try {
      // Get all merchants with events in this period
      const events = await prisma.event.findMany({
        where: {
          type: 'executed',
          createdAt: {
            gte: startDate,
            lt: endDate,
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

      if (events.length === 0) {
        logger.debug({ event: 'summaries.no_events_for_period', type });
        return;
      }

      // Group events by merchant and token
      const merchantTokenGroups = new Map<string, Map<string, typeof events>>();

      for (const event of events) {
        if (!merchantTokenGroups.has(event.merchant)) {
          merchantTokenGroups.set(event.merchant, new Map());
        }
        const merchantGroups = merchantTokenGroups.get(event.merchant)!;

        const token = event.token || 'unknown';
        if (!merchantGroups.has(token)) {
          merchantGroups.set(token, []);
        }
        merchantGroups.get(token)!.push(event);
      }

      // Generate summaries
      for (const [merchant, tokenGroups] of merchantTokenGroups) {
        for (const [token, merchantEvents] of tokenGroups) {
          // Calculate total amount
          let totalAmount = BigInt(0);
          for (const event of merchantEvents) {
            totalAmount += BigInt(event.amount);
          }

          // Check if summary already exists
          const existingSummary = await prisma.payoutSummary.findFirst({
            where: {
              merchant: merchant,
              startDate: startDate,
              endDate: endDate,
              type: type,
              currency: token,
            },
          });

          if (existingSummary) {
            // Update existing summary
            await prisma.payoutSummary.update({
              where: { id: existingSummary.id },
              data: {
                totalAmount: totalAmount.toString(),
                paymentCount: merchantEvents.length,
              },
            });
            logger.info({ event: 'summaries.updated', type, merchant: redactAddress(merchant) });
          } else {
            // Create new summary
            await prisma.payoutSummary.create({
              data: {
                merchant: merchant,
                startDate: startDate,
                endDate: endDate,
                type: type,
                totalAmount: totalAmount.toString(),
                paymentCount: merchantEvents.length,
                currency: token,
              },
            });
            logger.info({ event: 'summaries.created', type, merchant: redactAddress(merchant) });
          }
        }
      }
    } catch (error) {
      logger.error({ event: 'summaries.error', err: error });
    }
  }
}
