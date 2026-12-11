import { Module } from '@nestjs/common';
import {
  AccountResolver,
  BankMutationResolver,
  UserResolver,
} from './bank.resolvers.js';
import { LedgerService } from './ledger.service.js';

@Module({
  providers: [
    LedgerService,
    UserResolver,
    AccountResolver,
    BankMutationResolver,
  ],
  exports: [LedgerService],
})
export class BankModule { }
