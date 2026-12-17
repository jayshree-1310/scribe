#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/9586e5020366ce183b5ec3bc799a6278876686b61cbd41933fd05bd697ba9d74/contract';
import endContract from '../../snapshots/9586e5020366ce183b5ec3bc799a6278876686b61cbd41933fd05bd697ba9d74/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c1dca4a4e7e4150abe10f871f5dbef66dfefa837ced434271d9fcae0e39878cc/contract';
import startContract from '../../snapshots/c1dca4a4e7e4150abe10f871f5dbef66dfefa837ced434271d9fcae0e39878cc/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'auth',
        table: 'notificationMute',
        constraint: 'notificationMute_type_check_4a47c8d8',
      }),
      this.dropCheckConstraint({
        schema: 'notifications',
        table: 'notification',
        constraint: 'notification_type_check_4a47c8d8',
      }),
      this.addColumn({
        schema: 'beta',
        table: 'feedback',
        column: col('repliedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-temporal@1' },
        }),
      }),
      this.addColumn({
        schema: 'beta',
        table: 'feedback',
        column: col('reply', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'auth',
        table: 'notificationMute',
        constraint: 'notificationMute_type_check_bc498a3a',
        expression:
          "\"type\" IN ('CHANNEL_POST', 'COMMENT_REPLY', 'STORY_COMMENT', 'CLUB_DISCUSSION', 'NEW_STORY', 'NEW_CHAPTER', 'BADGE_EARNED', 'LEVEL_UP', 'CONTENT_HIDDEN', 'REPORT_RESOLVED', 'BETA_FEEDBACK', 'BETA_REPLY', 'LIST_ADDITION', 'LIST_FOLLOW', 'STORY_ADDED_TO_LIST')",
      }),
      this.addCheckConstraint({
        schema: 'notifications',
        table: 'notification',
        constraint: 'notification_type_check_bc498a3a',
        expression:
          "\"type\" IN ('CHANNEL_POST', 'COMMENT_REPLY', 'STORY_COMMENT', 'CLUB_DISCUSSION', 'NEW_STORY', 'NEW_CHAPTER', 'BADGE_EARNED', 'LEVEL_UP', 'CONTENT_HIDDEN', 'REPORT_RESOLVED', 'BETA_FEEDBACK', 'BETA_REPLY', 'LIST_ADDITION', 'LIST_FOLLOW', 'STORY_ADDED_TO_LIST')",
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
