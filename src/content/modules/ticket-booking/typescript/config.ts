/** Settings for the booking service, read once at startup. */
export const config = {
  // Three MongoDB servers form one replica set named "rs0":
  // one primary takes the writes, two secondaries keep copies.
  mongoUri: process.env.MONGO_URI
    ?? 'mongodb://db-1:27017,db-2:27017,db-3:27017/?replicaSet=rs0',
  database: 'ticketing',
  holdMinutes: 10,                  // a hold keeps seats for the customer while they pay
  defaultMaxTicketsPerCustomer: 4,
};
