import { expect, it } from 'vitest';
import raw from '../../public/study/ms-2025.json';
import { parseStudySnapshot } from '../../src/study/studySchema';
import { monthlyCounts, studyCsv } from '../../src/features/study/studyData';

const snapshot = parseStudySnapshot(raw);
it('monthly bars count orbital points rather than overlapping target windows', () => {
  const months = monthlyCounts(snapshot.detections);
  expect(months).toHaveLength(12);
  expect(months.reduce((sum, month) => sum + month.count, 0)).toBe(85);
  expect(monthlyCounts([]).every((month) => month.count === 0)).toBe(true);
});
it('CSV contains only the supplied selection with source and UTC evidence', () => {
  const selection = snapshot.detections.filter(
    (d) => d.municipality_code === '5008305',
  );
  const csv = studyCsv(snapshot, selection);
  expect(selection).toHaveLength(39);
  expect(csv.split('\r\n')).toHaveLength(40);
  expect(csv).toContain('Três Lagoas');
  expect(csv).toContain('https://dataserver-coids.inpe.br/');
  expect(csv).not.toContain(
    snapshot.detections.find((d) => d.municipality_code !== '5008305')!.id,
  );
});
