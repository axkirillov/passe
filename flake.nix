{
  description = "passe development shell";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { nixpkgs, ... }:
    let
      systems = [ "aarch64-linux" "x86_64-linux" "aarch64-darwin" ];
      forEach = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in {
      devShells = forEach (pkgs:
        let onLinux = pkgs.stdenv.hostPlatform.isLinux;
        in {
          default = pkgs.mkShell ({
            packages = with pkgs; [ nodejs_24 pnpm_10 python3 tmux zsh lsof ] ++ pkgs.lib.optionals onLinux [ xvfb-run ];
          } // pkgs.lib.optionalAttrs onLinux {
            ELECTRON_OVERRIDE_DIST_PATH = "${pkgs.electron_43-bin}/bin";
          });
        });
    };
}
