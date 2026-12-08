/* Count-free readiness only. Never enumerate cards, images, inputs or page text. */
(function(root){'use strict';
function read(doc){return {readyState:['loading','interactive','complete'].includes(doc.readyState)?doc.readyState:'unknown',blocked:!!doc.querySelector('input[type="password"],form[action*="login"],form[action*="checkpoint"],iframe[src*="captcha"],input[name="captcha_response"],[data-testid*="captcha"],[role="alertdialog"]')};}
const api={read};if(typeof module!=='undefined')module.exports=api;root.FlipPhotoDocumentReadiness=api;
})(globalThis);
