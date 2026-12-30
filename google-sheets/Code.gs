/**
 * IndiaMART leads in Google Sheets, free. By Workflow Decoded.
 * Guide: https://workflowdecoded.in/indiamart-leads-to-google-sheets.html
 * The key is kept in your own Google account. Nothing is sent to us.
 */
const MESSAGE = 'Hello {Name}, thank you for your enquiry about {Product} on IndiaMART. How many do you need, and where should we send it?';
const HEAD = ['Time', 'Name', 'Mobile', 'WhatsApp', 'Product', 'Message', 'City', 'State', 'Company', 'Email', 'Type', 'Status', 'Lead ID'];
const TYPES = { W: 'Enquiry', B: 'BuyLead', P: 'Phone call', BIZ: 'Catalogue view', WA: 'WhatsApp' };

function onOpen() {
  SpreadsheetApp.getUi().createMenu('IndiaMART')
    .addItem('1. Enter the key', 'enterKey')
    .addItem('2. Get new leads now', 'getNow')
    .addItem('3. Get new leads every 10 minutes', 'start')
    .addSeparator()
    .addItem('Bring in old leads too (365 days)', 'getOld')
    .addItem('Stop', 'stop')
    .addToUi();
}

function enterKey() {
  const ui = SpreadsheetApp.getUi();
  const answer = ui.prompt('Paste the Pull API key from IndiaMART’s Lead Manager', ui.ButtonSet.OK_CANCEL);
  const key = answer.getResponseText().trim();
  if (answer.getSelectedButton() !== ui.Button.OK || !key) return;
  settings_().setProperty('key', key);
  tell_('The key is saved. Now choose “2. Get new leads now”.');
}

function getNow() {
  try {
    const added = save_(ask_());
    tell_(added ? added + (added === 1 ? ' new lead' : ' new leads') : 'No new leads since the last time.');
  } catch (e) { tell_(e.message); }
}

function start() {
  if (!settings_().getProperty('key')) return tell_('First choose “1. Enter the key”.');
  stopTimers_();
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(10).create();
  tell_('New leads now arrive every 10 minutes, also when the sheet is closed.');
}

function stop() { stopTimers_(); settings_().deleteProperty('old'); tell_('Stopped. Your leads stay in the sheet.'); }

function getOld() {
  if (!settings_().getProperty('key')) return tell_('First choose “1. Enter the key”.');
  settings_().setProperty('old', String(Date.now()));
  start();
  tell_('Old leads come in week by week. IndiaMART gives one week at a time, so a full year takes about a day.');
}

/** Runs every 10 minutes: new leads, or one old week in turn. Every two hours it looks at the last three days again, so nothing is missed. */
function tick() {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) return;
  try {
    const s = settings_(), old = Number(s.getProperty('old')), day = 24 * 60 * 60 * 1000;
    if (old && s.getProperty('turn') === 'old') {
      s.setProperty('turn', 'new');
      const from = old - 6 * day;
      save_(ask_(from, old));
      if (Date.now() - from > 358 * day) s.deleteProperty('old'); else s.setProperty('old', String(from));
    } else {
      const run = (Number(s.getProperty('run')) || 0) + 1;
      s.setProperties({ turn: 'old', run: String(run % 12) });
      save_(run === 12 ? ask_(Date.now() - 3 * day, Date.now()) : ask_());
    }
  } catch (e) { console.log(e.message); } finally { lock.releaseLock(); }
}

/** Asks IndiaMART. Without dates it answers with the leads since the last time. */
function ask_(from, to) {
  const key = settings_().getProperty('key'), date = t => Utilities.formatDate(new Date(t), 'Asia/Kolkata', 'dd-MMM-yyyy');
  if (!key) throw new Error('First choose “1. Enter the key”.');
  const url = 'https://mapi.indiamart.com/wservce/crm/crmListing/v2/?glusr_crm_key=' + encodeURIComponent(key) +
    (from ? '&start_time=' + date(from) + '&end_time=' + date(to) : '');
  const text = UrlFetchApp.fetch(url, { muteHttpExceptions: true }).getContentText();
  let answer;
  try { answer = JSON.parse(text); } catch (e) { throw new Error('IndiaMART sent no usable answer. Try again in 10 minutes.'); }
  const code = Number(answer.CODE);
  if (code === 200) return answer.RESPONSE || [];
  if (code === 204) return [];
  if (code === 401) throw new Error('IndiaMART doesn’t accept this key. Make a new one in Lead Manager and enter it again.');
  if (code === 429) throw new Error('Too early. IndiaMART answers once every 5 minutes. Try again a little later.');
  throw new Error('IndiaMART says: ' + (answer.MESSAGE || 'error ' + code));
}

/** Writes the leads that aren’t in the sheet yet. The newest stand on top. */
function save_(leads) {
  const sheet = sheet_(), last = sheet.getLastRow(), width = HEAD.length;
  const seen = new Set(last > 1 ? sheet.getRange(2, width, last - 1, 1).getValues().map(r => String(r[0])) : []);
  const rows = [];
  leads.forEach(lead => {
    const id = String(lead.UNIQUE_QUERY_ID || '');
    if (!id || seen.has(id)) return;
    seen.add(id);
    rows.push(row_(lead, id));
  });
  if (!rows.length) return 0;
  sheet.getRange(last + 1, 1, rows.length, width).setValues(rows);
  sheet.getRange(last + 1, 12, rows.length, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(['New', 'Called', 'Quoted', 'Won', 'Lost'], true).build());
  sheet.getRange(2, 1, sheet.getLastRow() - 1, width).sort({ column: 1, ascending: false });
  return rows.length;
}

function row_(lead, id) {
  const name = String(lead.SENDER_NAME || '').trim(), product = lead.QUERY_PRODUCT_NAME || lead.QUERY_MCAT_NAME || lead.SUBJECT || '';
  const phone = phone_(lead.SENDER_MOBILE || lead.SENDER_MOBILE_ALT || lead.SENDER_PHONE, lead.SENDER_COUNTRY_ISO);
  const hello = MESSAGE.replace('{Name}', name && name !== 'IndiaMART Buyer' ? name : 'Sir/Madam').replace('{Product}', product || 'our product');
  const chat = phone ? '=HYPERLINK("https://wa.me/' + phone + '?text=' + encodeURIComponent(hello) + '","Open chat")' : '';
  let time = '';
  try { time = Utilities.parseDate(lead.QUERY_TIME, 'Asia/Kolkata', 'yyyy-MM-dd HH:mm:ss'); } catch (e) { time = safe_(lead.QUERY_TIME); }
  return [time, safe_(name), phone ? "'+" + phone : '', chat, safe_(product), safe_(lead.QUERY_MESSAGE), safe_(lead.SENDER_CITY),
    safe_(lead.SENDER_STATE), safe_(lead.SENDER_COMPANY), safe_(lead.SENDER_EMAIL), TYPES[lead.QUERY_TYPE] || safe_(lead.QUERY_TYPE), 'New', "'" + id];
}

/** Digits with the country code. A landline or a broken number gives an empty cell. */
function phone_(raw, country) {
  const text = String(raw || '').trim(), digits = text.replace(/\D/g, '').replace(/^0+/, '');
  const indian = /^(?:91)?([6-9]\d{9})$/.exec(digits);
  if (indian) return '91' + indian[1];
  return text.startsWith('+') && !digits.startsWith('91') && digits.length >= 8 && digits.length <= 15 ? digits : '';
}

/** Plain text. A buyer’s text that starts with = or + must never run as a formula. */
function safe_(value) {
  const text = String(value === null || value === undefined ? '' : value).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim();
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function sheet_() {
  const file = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = file.getSheetByName('Leads');
  if (sheet) return sheet;
  file.setSpreadsheetTimeZone('Asia/Kolkata');
  sheet = file.insertSheet('Leads', 0);
  sheet.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold').setBackground('#552d4e').setFontColor('#ffffff');
  sheet.setFrozenRows(1);
  sheet.getRange('A2:A').setNumberFormat('d mmm, h:mm am/pm');
  [130, 150, 140, 100, 200, 320, 110, 120, 170, 190, 110, 90, 110].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
  return sheet;
}

function settings_() { return PropertiesService.getUserProperties(); }
function stopTimers_() { ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'tick').forEach(t => ScriptApp.deleteTrigger(t)); }
function tell_(text) { SpreadsheetApp.getActiveSpreadsheet().toast(text, 'IndiaMART', 8); }
