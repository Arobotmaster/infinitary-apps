import { describe, expect, it } from "vitest";
import { NPM_REGISTRY, parseInstallEntry } from "./installSources";

// The approved plan INF-10462, part "policy-install-sources": entries are
// folder, git or npm (with an optional registry), as docs/managed-policy.md,
// "Install sources", spells them; an entry this version cannot read allows nothing.
describe("an install source entry as an administrator writes it", () => {
  it("reads each kind the page spells", () => {
    expect(parseInstallEntry("folder:/Library/Infinitary/Approved")).toEqual({
      kind: "folder",
      path: "/Library/Infinitary/Approved",
    });
    expect(parseInstallEntry("folder:C:\\ProgramData\\Infinitary\\Approved")).toEqual({
      kind: "folder",
      path: "C:\\ProgramData\\Infinitary\\Approved",
    });
    expect(parseInstallEntry("git:github.com/acme")).toEqual({
      kind: "git",
      host: "github.com",
      path: ["acme"],
    });
    expect(parseInstallEntry("git:https://git.example.com/team/tools.git/")).toEqual({
      kind: "git",
      host: "git.example.com",
      path: ["team", "tools"],
    });
    expect(parseInstallEntry("git:git@github.com:acme/runbooks")).toEqual({
      kind: "git",
      host: "github.com",
      path: ["acme", "runbooks"],
    });
    expect(parseInstallEntry("npm:@acme")).toEqual({
      kind: "npm",
      name: "@acme",
      registry: NPM_REGISTRY,
    });
    expect(parseInstallEntry("npm:@acme https://npm.example.com/api")).toEqual({
      kind: "npm",
      name: "@acme",
      registry: "https://npm.example.com/api/",
    });
    expect(parseInstallEntry("npm:left-pad")).toEqual({
      kind: "npm",
      name: "left-pad",
      registry: NPM_REGISTRY,
    });
  });

  it("reads none that could allow more than it says", () => {
    for (const entry of [
      "folder:Approved",
      "folder:~/Approved",
      "git:http://github.com/acme",
      "git:github.com/acme/../evil",
      "git:ext::sh -c touch",
      "npm:@acme http://npm.example.com/",
      "npm:@acme https://user:secret@npm.example.com/",
      "npm:@acme https://npm.example.com/ extra",
      "npm:github:acme/x",
      "npm:Acme",
      "tarball:https://example.com/x.tgz",
      "github.com/acme",
      "git:",
    ])
      expect(parseInstallEntry(entry), entry).toBeNull();
  });
});
