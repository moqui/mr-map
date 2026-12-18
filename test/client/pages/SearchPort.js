// The test controls place tile replies without fetching a real location.
const originalStream = window.streetStream.create;
window.streetStream.create = (...args) => {
    const stream = originalStream(...args);
    const search = stream.search;
    stream.search = (...params) => window.searchFixture ? window.searchFixture(...params) : search(...params);
    return stream;
};
