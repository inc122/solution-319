import {
  Field,
  Float,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { TransactionStatus } from '../generated/prisma/enums.js';

registerEnumType(TransactionStatus, { name: 'TransactionStatus' });

@ObjectType()
export class User {
  @Field(() => Int) id!: number;
  @Field() name!: string;
  // accounts, monthlyStats — через @ResolveField
}

@ObjectType()
export class Account {
  @Field(() => Int) id!: number;
  @Field() currency!: string;
  @Field(() => Float) balance!: number;
  @Field(() => Float) available!: number;
  // transactions — через @ResolveField
}

@ObjectType({
  description:
    'Операция с точки зрения счёта: amount со знаком (+ приход, − расход)',
})
export class AccountTransaction {
  @Field(() => Int) id!: number;
  @Field(() => Float) amount!: number;
  @Field(() => TransactionStatus) status!: TransactionStatus;
  @Field() createdAt!: Date;
}

@ObjectType()
export class MonthlyStat {
  @Field({ description: 'YYYY-MM (UTC)' }) month!: string;
  @Field() currency!: string;
  @Field(() => Float) income!: number;
  @Field(() => Float) expense!: number;
  @Field(() => Int) count!: number;
}

@ObjectType()
export class Transaction {
  @Field(() => Int) id!: number;
  @Field(() => Float) amount!: number;
  @Field(() => TransactionStatus) status!: TransactionStatus;
  @Field() createdAt!: Date;
}
