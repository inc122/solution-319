import { Injectable } from '@nestjs/common';
import { GraphQLError } from 'graphql';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { cents, round2 } from '../helpers/math.helper.js';

type Db = PrismaService | Prisma.TransactionClient;

export interface AccountBalance {
  balance: number;
  available: number;
}
export interface MonthlyStatRow {
  month: string;
  currency: string;
  income: number;
  expense: number;
  count: number;
}

const fail = (message: string, code: string) =>
  new GraphQLError(message, { extensions: { code } });

@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) { }

  async balances(
    accountIds: readonly number[],
    db: Db = this.prisma,
  ): Promise<Map<number, AccountBalance>> {
    const rows = await db.$queryRaw<
      { id: number; completed: number; held: number }[]
    >`
      SELECT a.id,
        COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'COMPLETED' AND t.account_to   = a.id), 0)
      - COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'COMPLETED' AND t.account_from = a.id), 0) AS completed,
        COALESCE(SUM(t.amount) FILTER (WHERE t.status = 'HELD'      AND t.account_from = a.id), 0) AS held
      FROM accounts a
      LEFT JOIN transactions t ON t.account_to = a.id OR t.account_from = a.id
      WHERE a.id = ANY(${accountIds}::int[])
      GROUP BY a.id`;
    const out = new Map<number, AccountBalance>();
    for (const r of rows) {
      const balance = round2(Number(r.completed));
      out.set(r.id, { balance, available: round2(balance - Number(r.held)) });
    }
    return out;
  }

  async monthlyStats(userId: number): Promise<MonthlyStatRow[]> {
    const rows = await this.prisma.$queryRaw<MonthlyStatRow[]>`
      SELECT to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
             a.currency AS currency,
             COALESCE(SUM(t.amount) FILTER (WHERE t.account_to   = a.id), 0) AS income,
             COALESCE(SUM(t.amount) FILTER (WHERE t.account_from = a.id), 0) AS expense,
             COUNT(DISTINCT t.id)::int AS count
      FROM transactions t
      JOIN accounts a ON a.user_id = ${userId} AND (t.account_to = a.id OR t.account_from = a.id)
      WHERE t.status = 'COMPLETED'
      GROUP BY 1, 2
      ORDER BY 1, 2`;
    return rows.map((r) => ({
      month: r.month,
      currency: r.currency.trim(),
      income: round2(Number(r.income)),
      expense: round2(Number(r.expense)),
      count: Number(r.count),
    }));
  }

  async accountsWithBalance(userId: number) {
    const accounts = await this.prisma.account.findMany({
      where: { userId },
      orderBy: { id: 'asc' },
    });
    const b = await this.balances(accounts.map((a) => a.id));
    return accounts.map((a) => ({
      id: a.id,
      currency: a.currency.trim(), // CHAR(3)
      ...(b.get(a.id) ?? { balance: 0, available: 0 }),
    }));
  }

  async transactionsOf(accountId: number) {
    const rows = await this.prisma.transaction.findMany({
      where: { OR: [{ accountFromId: accountId }, { accountToId: accountId }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map((t) => ({
      id: t.id,
      status: t.status,
      createdAt: t.createdAt,
      amount: t.accountToId === accountId ? t.amount : -t.amount,
    }));
  }

  deposit(accountId: number, amount: number) {
    return this.post(null, accountId, amount);
  }
  withdraw(accountId: number, amount: number) {
    return this.post(accountId, null, amount);
  }
  transfer(fromId: number, toId: number, amount: number) {
    return this.post(fromId, toId, amount);
  }

  private async post(
    fromId: number | null,
    toId: number | null,
    amount: number,
  ) {
    if (!(Number.isFinite(amount) && amount > 0)) {
      throw fail('amount должен быть положительным', 'BAD_USER_INPUT');
    }
    if (fromId !== null && fromId === toId) {
      throw fail('Нельзя переводить средства на тот же счёт', 'BAD_USER_INPUT');
    }

    const ids = [fromId, toId]
      .filter((x): x is number => x !== null)
      .sort((a, b) => a - b);

    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: number; currency: string }[]>`
        SELECT id, currency FROM accounts WHERE id = ANY(${ids}::int[]) ORDER BY id FOR UPDATE`;
      const byId = new Map(locked.map((a) => [a.id, a]));
      for (const id of ids)
        if (!byId.has(id)) throw fail(`Счёт ${id} не найден`, 'NOT_FOUND');

      if (
        fromId !== null &&
        toId !== null &&
        byId.get(fromId)!.currency !== byId.get(toId)!.currency
      ) {
        throw fail(
          'Перевод между счетами в разных валютах не поддерживается',
          'CURRENCY_MISMATCH',
        );
      }
      if (fromId !== null) {
        const { available } = (await this.balances([fromId], tx)).get(fromId)!;
        if (cents(available) < cents(amount)) {
          throw fail(
            `Недостаточно средств: доступно ${available}, требуется ${amount}`,
            'INSUFFICIENT_FUNDS',
          );
        }
      }
      return tx.transaction.create({
        data: {
          accountFromId: fromId,
          accountToId: toId,
          amount,
          status: 'COMPLETED',
          createdAt: new Date(),
        },
      });
    });
  }
}
