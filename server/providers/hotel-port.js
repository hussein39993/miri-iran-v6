'use strict';
// R6.7 hotel provider port: the single door between hotel bookings and any hotel supplier (Snapp Trip first, others later).
// Outcomes follow the flight ProviderPort: { outcome: 'success' | 'failure' | 'unknown' }. Money rules are the same as flights:
// the wallet holds the price, the supplier is called with no transaction open, money is captured only on a confirmed voucher,
// unknown answers keep the hold and go to recovery or an operator.
const { NotSupported } = require('../booking/provider-port');

class HotelProviderPort {
  get name() { return 'none'; }
  get capabilities() { return { availability: false, rooms: false, book: false, confirm: false, status: false, cancelRules: false, cancel: false, requiresHumanStep: false }; }
  async availability() { throw new NotSupported('availability'); }   // city or hotel + dates + guests -> offers with room ids and prices
  async rooms() { throw new NotSupported('rooms'); }                   // static room data for a hotel
  async cancelRules() { throw new NotSupported('cancelRules'); }       // per room: penalty rules before booking
  async book() { throw new NotSupported('book'); }                     // create + lock: supplier holds the room, returns a supplier code
  async confirm() { throw new NotSupported('confirm'); }               // confirm the locked booking -> voucher
  async status() { throw new NotSupported('status'); }                 // lookup by supplier code (recovery)
  async cancel() { throw new NotSupported('cancel'); }                 // inquiry penalty -> create cancellation -> accept
}

// Snapp Trip hotels. The operation list comes from the supplied Snapp Trip hotel PDF (r532-preview/vendor/transport.js HOTEL_OPS):
// cities, hotels, rooms, availability, calendars, booking create/lock/confirm/status, cancellation rules/inquiry/create/accept/reject.
// BLOCKED until the official hotel Swagger and an isolated hotel sandbox host are provided: the PDF gives paths but not the HTTP methods
// of lock/confirm nor the response shapes, and the vendored config refuses every hotel host (HOTEL_SANDBOX_BLOCKED).
// Until then hotels run in ASSISTED mode (server/hotels: staff confirm outside the platform, no payment).
const SNAPP_HOTEL_OPS = Object.freeze(['cities', 'cityHotels', 'hotels', 'hotelRooms', 'availHotels', 'availHotel', 'roomCalendar', 'cancelRules',
  'bookingCreate', 'bookingLock', 'bookingConfirm', 'bookingStatus', 'cancelInquiry', 'cancelCreate', 'cancelAccept']);
class SnappTripHotelProvider extends HotelProviderPort {
  get name() { return 'snapptrip_hotel_sandbox'; }
  get blocked() { return { reason: 'Waiting for the official Snapp Trip hotel API documentation (Swagger) and an isolated hotel sandbox host.', operations: SNAPP_HOTEL_OPS }; }
}
module.exports = { HotelProviderPort, SnappTripHotelProvider, SNAPP_HOTEL_OPS };
