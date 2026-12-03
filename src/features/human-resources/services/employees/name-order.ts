import { asc, sql } from 'drizzle-orm';

import { employees } from '@/drizzle/schema';

/**
 * Alphabetical order by full name as displayed (other names, then surname),
 * ignoring case and stray spaces. Names are stored in mixed case and the
 * database collation (C.UTF-8) would put all lowercase names after "Z".
 */
export const orderByEmployeeName = () => [
  asc(
    sql`lower(trim(regexp_replace(${employees.otherNames} || ' ' || ${employees.surname}, '[[:space:]]+', ' ', 'g')))`,
  ),
  asc(employees.id),
];
