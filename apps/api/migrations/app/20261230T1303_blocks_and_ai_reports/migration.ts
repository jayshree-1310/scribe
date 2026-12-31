#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/15a6514d3c4a057edede7bb9db972e3a0b7bf4ca73fc7d3bba767093bd9069e6/contract';
import endContract from '../../snapshots/15a6514d3c4a057edede7bb9db972e3a0b7bf4ca73fc7d3bba767093bd9069e6/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/2eecd33ca122707669459135cbada7dfd14000ec8e55160e5847054f7741c92f/contract';
import startContract from '../../snapshots/2eecd33ca122707669459135cbada7dfd14000ec8e55160e5847054f7741c92f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'ai',
        table: 'moderationDecision',
        constraint: 'moderationDecision_targetType_check_9328c492',
      }),
      this.dropCheckConstraint({
        schema: 'moderation',
        table: 'report',
        constraint: 'report_targetType_check_9328c492',
      }),
      this.dropCheckConstraint({
        schema: 'notifications',
        table: 'notification',
        constraint: 'notification_sourceType_check_84454683',
      }),
      this.createTable({
        schema: 'engagement',
        table: 'userBlock',
        columns: [
          col('blockedId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('blockerId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
        ],
        constraints: [primaryKey(['blockerId', 'blockedId'])],
      }),
      this.createTable({
        schema: 'moderation',
        table: 'aiAnswer',
        columns: [
          col('content', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('surface', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addCheckConstraint({
        schema: 'ai',
        table: 'moderationDecision',
        constraint: 'moderationDecision_targetType_check_67d031f2',
        expression:
          "\"targetType\" IN ('COMMENT', 'CLUB_DISCUSSION', 'CHANNEL_POST', 'STORY', 'CHAPTER', 'PROFILE', 'CLUB', 'CHANNEL', 'READING_LIST', 'AI_ANSWER')",
      }),
      this.addCheckConstraint({
        schema: 'moderation',
        table: 'report',
        constraint: 'report_targetType_check_67d031f2',
        expression:
          "\"targetType\" IN ('COMMENT', 'CLUB_DISCUSSION', 'CHANNEL_POST', 'STORY', 'CHAPTER', 'PROFILE', 'CLUB', 'CHANNEL', 'READING_LIST', 'AI_ANSWER')",
      }),
      this.addCheckConstraint({
        schema: 'notifications',
        table: 'notification',
        constraint: 'notification_sourceType_check_2eb6d4c1',
        expression:
          "\"sourceType\" IN ('COMMENT', 'CLUB_DISCUSSION', 'CHANNEL_POST', 'STORY', 'CHAPTER', 'PROFILE', 'CLUB', 'CHANNEL', 'READING_LIST', 'AI_ANSWER')",
      }),
      this.createIndex({
        schema: 'engagement',
        table: 'userBlock',
        index: 'userBlock_blockedId_idx_e3047657',
        columns: ['blockedId'],
      }),
      this.createIndex({
        schema: 'engagement',
        table: 'userBlock',
        index: 'userBlock_blockerId_idx_a25bd35c',
        columns: ['blockerId'],
      }),
      this.createIndex({
        schema: 'moderation',
        table: 'aiAnswer',
        index: 'aiAnswer_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.addForeignKey({
        schema: 'engagement',
        table: 'userBlock',
        foreignKey: {
          name: 'userBlock_blockerId_fkey',
          columns: ['blockerId'],
          references: { schema: 'auth', table: 'user', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'engagement',
        table: 'userBlock',
        foreignKey: {
          name: 'userBlock_blockedId_fkey',
          columns: ['blockedId'],
          references: { schema: 'auth', table: 'user', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'moderation',
        table: 'aiAnswer',
        foreignKey: {
          name: 'aiAnswer_userId_fkey',
          columns: ['userId'],
          references: { schema: 'auth', table: 'user', columns: ['id'] },
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
