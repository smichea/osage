// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {boxVisibility} from './box-visibility.mjs';
import {shareBoxPages} from './box-pages.mjs';

self.onmessage = ({data})=>{
  const field=boxVisibility(data);
  const result=data.pageSize===undefined ? field : shareBoxPages(field,data.pageSize);
  self.postMessage(result,[result.pixels.buffer]);
};
