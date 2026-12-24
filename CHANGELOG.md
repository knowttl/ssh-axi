# Changelog

## [0.2.2](https://github.com/knowttl/ssh-axi/compare/ssh-axi-v0.2.1...ssh-axi-v0.2.2) (2026-12-24)


### Bug Fixes

* keep the earlier rules in hosted runs ([#51](https://github.com/knowttl/ssh-axi/issues/51)) ([344ffd6](https://github.com/knowttl/ssh-axi/commit/344ffd63a81d297461a1816a5af3d0ee765028b9))
* load no package with the argument parser ([#53](https://github.com/knowttl/ssh-axi/issues/53)) ([6f9a1df](https://github.com/knowttl/ssh-axi/commit/6f9a1dfe3eac3e124c614d78b6e805712c93689e))

## [0.2.1](https://github.com/knowttl/ssh-axi/compare/ssh-axi-v0.2.0...ssh-axi-v0.2.1) (2026-12-24)


### Bug Fixes

* allow native sudo, a profile timeout cap and write labels for connections ([#49](https://github.com/knowttl/ssh-axi/issues/49)) ([4ecbb1e](https://github.com/knowttl/ssh-axi/commit/4ecbb1e70f29dd5932503b004121b5b85d498033))
* include static gates in full isolated validation ([#40](https://github.com/knowttl/ssh-axi/issues/40)) ([218f867](https://github.com/knowttl/ssh-axi/commit/218f867994283712f7a37d33be02d063c5de416b))
* keep /tmp checkouts accessible and the inner /tmp private in the netns wrapper ([#42](https://github.com/knowttl/ssh-axi/issues/42)) ([0f0c970](https://github.com/knowttl/ssh-axi/commit/0f0c970212dc636907e44432777044596c37286f))
* list every command in the usage error ([#46](https://github.com/knowttl/ssh-axi/issues/46)) ([ca0ff48](https://github.com/knowttl/ssh-axi/commit/ca0ff489a0e099f6c87259a07cb0f4919fe03bcd))
* preserve command syntax errors after sudo authentication ([#35](https://github.com/knowttl/ssh-axi/issues/35)) ([0991860](https://github.com/knowttl/ssh-axi/commit/0991860fdc06acad4d913916235ee2cae26aeef6))
* refuse read-only before reading the credential and fit exec defaults to the profile ([#50](https://github.com/knowttl/ssh-axi/issues/50)) ([56204bd](https://github.com/knowttl/ssh-axi/commit/56204bd6a18d8a5ff6a6953cae1da9eece3ac440))
* shorten the home view bin path only beneath the home directory ([#45](https://github.com/knowttl/ssh-axi/issues/45)) ([eee7600](https://github.com/knowttl/ssh-axi/commit/eee7600566bb0067272030148d26466dca909d70))
* tighten retired-gate doc guard markdown and changelog filters ([#39](https://github.com/knowttl/ssh-axi/issues/39)) ([113c346](https://github.com/knowttl/ssh-axi/commit/113c3468214ad4b4feec886166a0c79a793b70e7))

## [0.2.0](https://github.com/knowttl/ssh-axi/compare/ssh-axi-v0.1.3...ssh-axi-v0.2.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* SSH_AXI_WRITE_LOG is no longer read and native exec and doctor no longer create or check a command journal. Values such as yes, which previously enabled read-only mode, now fail with CONFIG_INVALID.

### Features

* allow native SSH exec without confirmation ([#33](https://github.com/knowttl/ssh-axi/issues/33)) ([0fb5415](https://github.com/knowttl/ssh-axi/commit/0fb5415f09b385c7912d650c64d31e37c1923a77))

## [0.1.3](https://github.com/knowttl/ssh-axi/compare/ssh-axi-v0.1.2...ssh-axi-v0.1.3) (2026-11-14)


### Features

* support password authentication ([#27](https://github.com/knowttl/ssh-axi/issues/27)) ([038d709](https://github.com/knowttl/ssh-axi/commit/038d70973937bf7ac6e41055f3a65f7502c0efbb))

## [0.1.2](https://github.com/knowttl/ssh-axi/compare/ssh-axi-v0.1.1...ssh-axi-v0.1.2) (2026-11-02)


### Bug Fixes

* license the package under MIT ([#23](https://github.com/knowttl/ssh-axi/issues/23)) ([c7b1e22](https://github.com/knowttl/ssh-axi/commit/c7b1e221be9306f573da3d237ae54b6bf6b1e2c3))
* preserve UTF-8 output prefixes across SSH chunks ([#19](https://github.com/knowttl/ssh-axi/issues/19)) ([76bedbe](https://github.com/knowttl/ssh-axi/commit/76bedbea88bfff2439346c04dc25c9ae871cb891))
* scope hosted conformance checks to the selected journey slice ([#21](https://github.com/knowttl/ssh-axi/issues/21)) ([45c636d](https://github.com/knowttl/ssh-axi/commit/45c636da0339cab23585a180c79438b7fc6e3dbc))

## [0.1.1](https://github.com/knowttl/ssh-axi/compare/ssh-axi-v0.1.0...ssh-axi-v0.1.1) (2026-11-01)


### Features

* add confirmed bounded SSH command execution ([#7](https://github.com/knowttl/ssh-axi/issues/7)) ([71d6fe7](https://github.com/knowttl/ssh-axi/commit/71d6fe73c4887519c14d8660eb53147002e6f39f))
* add SSH host discovery and authentication checks ([#4](https://github.com/knowttl/ssh-axi/issues/4)) ([a7246a2](https://github.com/knowttl/ssh-axi/commit/a7246a273c0f1040127e2473c1949c7057c7f08f))
* expose credential sources and extend hosted journey support ([#11](https://github.com/knowttl/ssh-axi/issues/11)) ([8c1cdb9](https://github.com/knowttl/ssh-axi/commit/8c1cdb9a1609cf930e9b022ef6112932fef7d49e))
* support reusable hosted SSH connections ([#9](https://github.com/knowttl/ssh-axi/issues/9)) ([8956304](https://github.com/knowttl/ssh-axi/commit/8956304cbd1bdadbcbae20428d4139e02730dada))


### Bug Fixes

* improve journal custody checks, command help, and timeout reporting ([#15](https://github.com/knowttl/ssh-axi/issues/15)) ([f2d7e49](https://github.com/knowttl/ssh-axi/commit/f2d7e49103ecf24cca37c8180207d6a9c0dbc102))
