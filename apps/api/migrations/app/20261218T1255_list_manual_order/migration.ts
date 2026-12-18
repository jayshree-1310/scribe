#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/9586e5020366ce183b5ec3bc799a6278876686b61cbd41933fd05bd697ba9d74/contract';
import startContract from '../../snapshots/9586e5020366ce183b5ec3bc799a6278876686b61cbd41933fd05bd697ba9d74/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/b4b6a11aa6e093ca00fb148ef070a2f07b2f5a741b00a72521770d6c04fcc149/contract';
import endContract from '../../snapshots/b4b6a11aa6e093ca00fb148ef070a2f07b2f5a741b00a72521770d6c04fcc149/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'lists',
        table: 'listEntry',
        column: col('position', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'lists',
        table: 'readingList',
        column: col('manualOrder', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
