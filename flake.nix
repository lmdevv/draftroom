{
  description = "Draftroom editor development tools";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs = { nixpkgs, ... }: {
    devShells = nixpkgs.lib.genAttrs [
      "x86_64-linux" "aarch64-linux" "aarch64-darwin"
    ] (system:
      let pkgs = nixpkgs.legacyPackages.${system};
      in {
        default = pkgs.mkShell {
          packages =
            [ pkgs.nodejs_24 pkgs.pnpm pkgs.git pkgs.poppler-utils ]
            ++ pkgs.lib.optionals pkgs.stdenv.isLinux [ pkgs.electron pkgs.xvfb-run ];
          shellHook = pkgs.lib.optionalString pkgs.stdenv.isLinux ''
            export ELECTRON_OVERRIDE_DIST_PATH="${pkgs.electron.dist}"
            export ELECTRON_SKIP_BINARY_DOWNLOAD=1
          '';
        };
      });
  };
}
