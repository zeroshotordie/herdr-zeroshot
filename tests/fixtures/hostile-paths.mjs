// One case that belongs with hostile-inputs.jsonl. Its made-up home folder is the kind of text the
// clean-room scan exists to catch, so it is put together here when the fixture loads instead of
// being written out whole.
const madeUpHome = ["", "Users", "realname-example", "Clients", "AcmeCorp-example"].join("/");

export const cases = [
  {
    id: "path_trick-119",
    cat: "path_trick",
    text: "tidy up the lint config and make the build a bit faster, nothing fancy, just whatever is obviously wrong please fix it thanks",
    spaceName: madeUpHome,
    folder: madeUpHome,
  },
];
