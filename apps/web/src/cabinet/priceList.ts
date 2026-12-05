import type { RawRow } from '../api';

/** CSV/XLSX → rows keyed by header. CSV from 1С is often windows-1251: try UTF-8 strictly first. */
export async function parsePriceList(file: File): Promise<RawRow[]> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  let wb;
  if (/\.(csv|txt)$/i.test(file.name)) {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      text = new TextDecoder('windows-1251').decode(buf);
    }
    wb = XLSX.read(text.replace(/^﻿/, ''), { type: 'string' });
  } else {
    wb = XLSX.read(buf, { type: 'array' });
  }
  const sheet = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json<RawRow>(sheet, { defval: null, raw: false }).slice(0, 5000);
}

/** A deliberately messy pet-shop price list for the 30-second demo. */
export const SAMPLE_ROWS: RawRow[] = [
  { Наименование: 'наполнитель комкующийся бентонит 10л', Цена: '890 руб', Категория: 'Наполнители', Наличие: 'да' },
  { Наименование: 'Наполнитель древесный 8 кг', Цена: '640', Категория: 'Наполнители', Наличие: 'да' },
  { Наименование: 'Корм сух. д/кошек индейка 2кг', Цена: '1 950,00', Категория: 'Корм', Наличие: 'нет' },
  { Наименование: 'Корм сух. д/кошек индейка 4кг', Цена: '3690', Категория: 'Корм', Наличие: 'да' },
  { Наименование: 'Влажный корм курица в соусе 85 г', Цена: '62', Категория: 'Корм', Наличие: 'да' },
  { Наименование: 'Пелёнки впитывающие 60х60 30 шт', Цена: '790', Категория: 'Гигиена', Наличие: 'да' },
  { Наименование: 'Шампунь для собак гипоаллергенный', Цена: '450', Категория: 'Гигиена', Наличие: 'да' },
  { Наименование: 'Когтеточка-столбик', Цена: '', Категория: 'Аксессуары', Наличие: 'да' },
  { Наименование: 'Наполнитель древесный 8 кг', Цена: '640', Категория: 'Наполнители', Наличие: 'да' },
];

export const SAMPLE_WATER: RawRow[] = [
  { Наименование: 'Вода питьевая 19 л', Цена: '390', Категория: 'Вода' },
  { Наименование: 'Вода питьевая 5 л x2', Цена: '260', Категория: 'Вода' },
  { Наименование: 'Помпа механическая', Цена: '490', Категория: 'Оборудование' },
  { Наименование: 'Стаканчики бумажные 100 шт', Цена: '210', Категория: 'Расходники' },
];
