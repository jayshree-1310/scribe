#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4e78549436ca508aadd25c219590f1319eb21efef8b109ce2a8dcf696ab8fc73/contract';
import startContract from '../../snapshots/4e78549436ca508aadd25c219590f1319eb21efef8b109ce2a8dcf696ab8fc73/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/5be39bf05844852fb6999c3829b248f5abf7584c8d366e7e50db35976d05fb08/contract';
import endContract from '../../snapshots/5be39bf05844852fb6999c3829b248f5abf7584c8d366e7e50db35976d05fb08/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'auth',
        table: 'notificationMute',
        constraint: 'notificationMute_type_check_95c8c07c',
      }),
      this.dropCheckConstraint({
        schema: 'notifications',
        table: 'notification',
        constraint: 'notification_type_check_95c8c07c',
      }),
      this.addCheckConstraint({
        schema: 'auth',
        table: 'notificationMute',
        constraint: 'notificationMute_type_check_c5ca7a13',
        expression:
          "\"type\" IN ('CHANNEL_POST', 'COMMENT_REPLY', 'STORY_COMMENT', 'CLUB_DISCUSSION', 'NEW_STORY', 'NEW_CHAPTER', 'BADGE_EARNED', 'LEVEL_UP', 'CONTENT_HIDDEN', 'REPORT_RESOLVED', 'BETA_FEEDBACK', 'LIST_ADDITION', 'LIST_FOLLOW')",
      }),
      this.addCheckConstraint({
        schema: 'notifications',
        table: 'notification',
        constraint: 'notification_type_check_c5ca7a13',
        expression:
          "\"type\" IN ('CHANNEL_POST', 'COMMENT_REPLY', 'STORY_COMMENT', 'CLUB_DISCUSSION', 'NEW_STORY', 'NEW_CHAPTER', 'BADGE_EARNED', 'LEVEL_UP', 'CONTENT_HIDDEN', 'REPORT_RESOLVED', 'BETA_FEEDBACK', 'LIST_ADDITION', 'LIST_FOLLOW')",
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
