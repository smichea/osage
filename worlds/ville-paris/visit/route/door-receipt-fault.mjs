// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Injected into Chromium after loading the real SDK. The transport has decoded
// this message; the normal Session delivery method and application do not see it.
export function dropFirstActionResult(Session, matches, observe) {
  const deliver=Session.prototype.deliver;
  let armed=true;
  Session.prototype.deliver=function(packet) {
    if(armed && packet.message.case==='actionResult' && matches(packet.message.value)) {
      armed=false;
      observe(this,packet.message.value);
      return;
    }
    return deliver.apply(this,arguments);
  };
}
