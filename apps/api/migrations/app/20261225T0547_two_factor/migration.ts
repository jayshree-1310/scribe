#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2eecd33ca122707669459135cbada7dfd14000ec8e55160e5847054f7741c92f/contract';
import endContract from '../../snapshots/2eecd33ca122707669459135cbada7dfd14000ec8e55160e5847054f7741c92f/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b4b6a11aa6e093ca00fb148ef070a2f07b2f5a741b00a72521770d6c04fcc149/contract';
import startContract from '../../snapshots/b4b6a11aa6e093ca00fb148ef070a2f07b2f5a741b00a72521770d6c04fcc149/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, lit, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'auth',
        table: 'twoFactor',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('enabledAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-temporal@1' } }),
          col('lastUsedStep', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('secret', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['userId'])],
      }),
      this.createTable({
        schema: 'auth',
        table: 'twoFactorRecoveryCode',
        columns: [
          col('codeHash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['userId', 'codeHash'])],
      }),
      this.createIndex({
        schema: 'auth',
        table: 'twoFactorRecoveryCode',
        index: 'twoFactorRecoveryCode_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.addForeignKey({
        schema: 'auth',
        table: 'twoFactor',
        foreignKey: {
          name: 'twoFactor_userId_fkey',
          columns: ['userId'],
          references: { schema: 'auth', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'auth',
        table: 'twoFactorRecoveryCode',
        foreignKey: {
          name: 'twoFactorRecoveryCode_userId_fkey',
          columns: ['userId'],
          references: { schema: 'auth', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
