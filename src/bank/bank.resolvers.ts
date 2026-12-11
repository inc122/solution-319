import {
  Args,
  Float,
  Int,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { PrismaService } from '../prisma/prisma.service.js';
import { LedgerService } from './ledger.service.js';
import {
  Account,
  AccountTransaction,
  MonthlyStat,
  Transaction,
  User,
} from './models.js';

@Resolver(() => User)
export class UserResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
  ) { }

  // name в схеме не уникален — берём первого по id
  @Query(() => User, { nullable: true })
  user(@Args('name') name: string) {
    return this.prisma.user.findFirst({
      where: { name },
      orderBy: { id: 'asc' },
    });
  }

  @ResolveField(() => [Account])
  accounts(@Parent() user: User) {
    return this.ledger.accountsWithBalance(user.id);
  }

  @ResolveField(() => [MonthlyStat])
  monthlyStats(@Parent() user: User) {
    return this.ledger.monthlyStats(user.id);
  }
}

@Resolver(() => Account)
export class AccountResolver {
  constructor(private readonly ledger: LedgerService) { }

  @ResolveField(() => [AccountTransaction])
  transactions(@Parent() account: Account) {
    return this.ledger.transactionsOf(account.id);
  }
}

@Resolver()
export class BankMutationResolver {
  constructor(private readonly ledger: LedgerService) { }

  @Mutation(() => Transaction, { description: 'Пополнение счёта' })
  deposit(
    @Args('accountId', { type: () => Int }) accountId: number,
    @Args('amount', { type: () => Float }) amount: number,
  ) {
    return this.ledger.deposit(accountId, amount);
  }

  @Mutation(() => Transaction, { description: 'Списание средств' })
  withdraw(
    @Args('accountId', { type: () => Int }) accountId: number,
    @Args('amount', { type: () => Float }) amount: number,
  ) {
    return this.ledger.withdraw(accountId, amount);
  }

  @Mutation(() => Transaction, {
    description: 'Перевод между счетами (одна валюта)',
  })
  transfer(
    @Args('fromAccountId', { type: () => Int }) fromAccountId: number,
    @Args('toAccountId', { type: () => Int }) toAccountId: number,
    @Args('amount', { type: () => Float }) amount: number,
  ) {
    return this.ledger.transfer(fromAccountId, toAccountId, amount);
  }
}
