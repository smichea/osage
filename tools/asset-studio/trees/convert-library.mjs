// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {readFile} from 'node:fs/promises';
import {readLibrary} from './library.mjs';

const data = readLibrary(JSON.parse(await readFile(process.argv[2], 'utf8')));
const unique = new Set(data.profiles.map(({species, dna}) => JSON.stringify([species, dna])));
console.error(data.profiles.length, 'profiles,', unique.size, 'distinct native parameter sets');
console.log(JSON.stringify(data));
