#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/15a6514d3c4a057edede7bb9db972e3a0b7bf4ca73fc7d3bba767093bd9069e6/contract';
import startContract from '../../snapshots/15a6514d3c4a057edede7bb9db972e3a0b7bf4ca73fc7d3bba767093bd9069e6/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/cd66289bf18e66ace01d13396097e963b1d633c3d0a09dd13ab6db65854229de/contract';
import endContract from '../../snapshots/cd66289bf18e66ace01d13396097e963b1d633c3d0a09dd13ab6db65854229de/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'content',
        table: 'chapterRevision',
        columns: [
          col('chapterId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('content', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('replacedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('title', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('wordCount', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'content',
        table: 'chapterRevision',
        index: 'chapterRevision_chapterId_idx_411dd3d6',
        columns: ['chapterId'],
      }),
      this.createIndex({
        schema: 'content',
        table: 'chapterRevision',
        index: 'chapterRevision_chapterId_replacedAt_idx_33259602',
        columns: ['chapterId', 'replacedAt'],
      }),
      this.addForeignKey({
        schema: 'content',
        table: 'chapterRevision',
        foreignKey: {
          name: 'chapterRevision_chapterId_fkey',
          columns: ['chapterId'],
          references: { schema: 'content', table: 'chapter', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
